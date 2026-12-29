package io.acadus.engine.latex

import com.intellij.util.concurrency.AppExecutorUtil
import io.acadus.engine.tikz.TikzCancel
import io.acadus.engine.tikz.TikzIo
import io.acadus.engine.tikz.TikzProcessResult
import io.acadus.engine.tikz.TikzWorkspace
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.add
import kotlinx.serialization.json.addJsonArray
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.InvalidPathException
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executor

// Runs TeX for the previews (TikZ pictures and slides): one time limit and one cancellation over all programs of a
// compile, a dumped preamble that saves loading it again, and the errors with their file and line. Port of
// `core/src/latex/TexRun.ts`.

data class TexProblem(val message: String, /** Line in the document (from 1), when TeX named one that is in it. */ val line: Int? = null)

/** [kind] is `no-tex` (a needed program is not installed), `cancelled` (a newer compile replaced this one) or `failed`. */
data class TexFailure(val kind: String, val problems: List<TexProblem>, val log: String? = null)

class TexCancelled : RuntimeException()

class TexFailed(val failure: TexFailure) : RuntimeException(failure.problems.firstOrNull()?.message ?: failure.kind) {
    constructor(message: String, kind: String = "failed") : this(TexFailure(kind, listOf(TexProblem(message))))

    companion object {
        fun noProgram(program: String, seeing: String) =
            TexFailed("$program was not found. Install a TeX distribution to see $seeing.", "no-tex")
    }
}

/** What [work] returns, or its failure through [failed]. */
inline fun <T> texGuarded(failed: (TexFailure) -> T, work: () -> T): T = try {
    work()
} catch (_: TexCancelled) {
    failed(TexFailure("cancelled", emptyList()))
} catch (e: TexFailed) {
    failed(e.failure)
} catch (e: IOException) {
    failed(TexFailure("failed", listOf(TexProblem(e.message ?: e.toString()))))
}

/** The programs of one compile: shared time limit, cancellation and search paths. */
class TexRun(
    private val workspace: TikzWorkspace,
    /** The folder TeX runs in. */
    val rootDir: Path,
    /** The temporary folder it writes to. */
    val dir: Path,
    val cancel: TikzCancel,
    private val deadline: Long,
) {
    /** Folder of dumped formats, once one is in use. */
    var formats: Path? = null

    init {
        // `acadus.sty` for `\acadusvalue`, in the folder where TEXINPUTS looks first.
        STYLES.forEach { (name, bytes) -> Files.write(dir.resolve(name), bytes) }
    }

    fun process(argv: List<String>, cwd: Path = rootDir, extra: Map<String, String> = emptyMap()): TikzProcessResult {
        if (cancel.isCancelled) throw TexCancelled()
        val remaining = deadline - System.currentTimeMillis()
        if (remaining <= 0) throw TexFailed(TOO_LONG)
        val separator = File.pathSeparator
        val env = buildMap {
            // TeX wraps its output at 79 characters, which would split file names and messages.
            put("max_print_line", "2000")
            put("error_line", "254")
            put("half_error_line", "238")
            // The trailing separator keeps TeX's own search path.
            put("TEXINPUTS", listOf(dir.toString(), ".", "").joinToString(separator))
            formats?.let { put("TEXFORMATS", "$it$separator") }
            putAll(extra)
        }
        val result = workspace.processes.run(argv, cwd, env, remaining, cancel)
        if (result.cancelled || cancel.isCancelled) throw TexCancelled()
        if (result.timedOut) throw TexFailed(TOO_LONG)
        // Not permitted to start, as in an untrusted project: say that, not that the program is missing.
        result.refusal?.let { throw TexFailed(it) }
        return result
    }

    companion object {
        private const val TOO_LONG = "TeX took too long and was stopped."

        private val STYLES: Map<String, ByteArray> by lazy {
            listOf("acadus.sty", "acadus-values.sty").mapNotNull { name ->
                TexRun::class.java.getResourceAsStream("/latex/$name")?.use { name to it.readBytes() }
            }.toMap()
        }

        /** The text of the styles every run has, part of a format's identity. */
        internal val stylesText: String by lazy { STYLES.values.joinToString("") { it.toString(Charsets.UTF_8) } }

        private val MAGIC = Regex("""%\s*!TEX\s+(?:TS-)?program\s*=\s*(lualatex|xelatex)""", RegexOption.IGNORE_CASE)
        private val NEEDS_LUA = Regex(
            """\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^}]*\b(fontspec|unicode-math|polyglossia|luacode|luatexbase)\b|\\directlua|\\usetikzlibrary\s*\{[^}]*graphdrawing""",
        )

        /** The engine other than pdfTeX that the document or a setting asks for. [code] is without comments. */
        fun unicodeProgram(workspace: TikzWorkspace, written: String, code: String): String? {
            MAGIC.find(written)?.let { return it.groupValues[1].lowercase() }
            workspace.unicodeEngine()?.let { return it }
            return if (NEEDS_LUA.containsMatchIn(code)) "lualatex" else null
        }

        private val LOCATED = Regex("""^(.*?\.(?:tex|sty|cls|def|cfg|code\.tex|tikz|aux|nav|toc|snm|out|bbl|vrb)):(\d+): (.*)$""")
        private val BARE = Regex("""^! (.*)$""")
        private val FATAL = Regex("""^ ?==> Fatal error|^Emergency stop""")
        private val SOURCE_LINE = Regex("""^l\.\d+ """)
        private val LAST_COMMAND = Regex("""(\\[A-Za-z@]+)\s*$""")
        private const val MAX_PROBLEMS = 5

        /**
         * The first errors of a TeX run made with `-file-line-error`. [place] turns a file name and a line of what
         * TeX read into the problem a person sees, and gets the lines TeX wrote below the error too.
         */
        fun texErrors(
            output: String,
            place: (file: String, line: Int, message: String, after: List<String>) -> TexProblem,
        ): List<TexProblem> {
            val lines = output.lines()
            val problems = LinkedHashSet<TexProblem>()
            for ((index, text) in lines.withIndex()) {
                if (problems.size >= MAX_PROBLEMS) break
                val located = LOCATED.find(text)
                val bare = if (located == null) BARE.find(text) ?: continue else null
                var message = (located?.groupValues?.get(3) ?: bare!!.groupValues[1]).trim()
                if (FATAL.containsMatchIn(message) && problems.isNotEmpty()) continue
                val after = lines.subList(index + 1, minOf(lines.size, index + 12))
                if (message == "Undefined control sequence.") {
                    val at = after.firstOrNull { SOURCE_LINE.containsMatchIn(it) }
                    val command = at?.let { LAST_COMMAND.find(it)?.groupValues?.get(1) }
                    if (command != null) message = "Undefined control sequence $command."
                }
                val line = located?.groupValues?.get(2)?.toIntOrNull()
                problems.add(
                    if (line == null) TexProblem(message)
                    else place(located.groupValues[1].replace('\\', '/').substringAfterLast('/'), line, message, after),
                )
            }
            return problems.toList()
        }
    }
}

/** A dumped preamble. */
class TexFormat(
    /** What `-fmt=` is given. */
    val name: String,
    /** Written when the document compiles only without the format, so that it is not dumped again. */
    val failed: Path,
)

class TexFormatRequest(
    /** `latex` or `pdflatex`. */
    val program: String,
    /** Everything up to `\begin{document}`. */
    val preamble: String,
    /** What else the format depends on: the text of the files the preamble reads. */
    val parts: List<String>,
    /** The file [preamble] and `\dump` are written to. TeX names it in its errors. */
    val dumpFile: String,
    /** Files that may change without making the format outdated. */
    val ignored: Set<Path> = emptySet(),
)

/**
 * Preambles dumped as TeX formats, which halves the time of a compile. Kept in the folder [area] of the cache by the
 * hash of everything the preamble reads.
 *
 * @param shared dump on its own, so that compiles that need the same format wait for one dump, and a compile that is
 *   cancelled leaves it running for the next one
 */
class TexFormats(
    private val workspace: TikzWorkspace,
    private val area: Path,
    private val shared: Boolean = false,
    private val background: Executor = AppExecutorUtil.getAppExecutorService(),
    private val timeLimitMs: Long = 60_000,
) {
    private val versions = ConcurrentHashMap<String, String>()
    private val dumping = ConcurrentHashMap<String, CompletableFuture<Boolean>>()
    private val disposal = TikzCancel()

    fun dispose() = disposal.cancel()

    /** Asked once per program, outside any one compile, so that a cancelled preview cannot fail it for another. */
    private fun version(program: String): String = versions[program] ?: run {
        val result = workspace.processes.run(listOf(program, "--version"), workspace.root, emptyMap(), 10_000, TikzCancel())
        val line = result.stdout.lineSequence().firstOrNull().orEmpty()
        if (!result.startError) versions[program] = line
        line
    }

    private class Target(val folder: Path, val name: String) {
        val file: Path = folder.resolve("$name.fmt")
        val failed: Path = folder.resolve("$name.failed")
        val inputs: Path = folder.resolve("$name.inputs.json")
    }

    /** The format of a preamble, dumped when needed. Null when this preamble cannot be dumped. */
    fun formatFor(run: TexRun, request: TexFormatRequest): TexFormat? {
        val hash = MessageDigest.getInstance("SHA-256")
        for (part in listOf(request.program, version(request.program), request.preamble, TexRun.stylesText) + request.parts) {
            hash.update(part.toByteArray())
            hash.update(0)
        }
        val name = "acadus-" + hash.digest().joinToString("") { "%02x".format(it) }.substring(0, 24)
        val target = Target(area.resolve("formats"), name)
        if (Files.exists(target.failed)) return null
        run.formats = target.folder
        val made = when {
            Files.exists(target.file) && unchanged(target.inputs) -> true
            shared -> sharedDump(run, request, target)
            else -> dump(run, request, target)
        }
        return if (made) TexFormat(name, target.failed) else null
    }

    private fun sharedDump(run: TexRun, request: TexFormatRequest, target: Target): Boolean {
        val made = CompletableFuture<Boolean>()
        val future = dumping.putIfAbsent(target.name, made) ?: made.also {
            background.execute {
                try {
                    made.complete(dumpAlone(run.rootDir, request, target))
                } catch (e: Throwable) {
                    made.completeExceptionally(e)
                } finally {
                    dumping.remove(target.name, made)
                }
            }
        }
        // Stops waiting on cancellation. The dump itself goes on.
        val waiting = future.thenApply { it }
        val stop = run.cancel.onCancel { waiting.completeExceptionally(TexCancelled()) }
        try {
            return waiting.get()
        } catch (e: ExecutionException) {
            throw e.cause ?: e
        } finally {
            stop()
        }
    }

    private fun dumpAlone(rootDir: Path, request: TexFormatRequest, target: Target): Boolean {
        val dir = Files.createTempDirectory("acadus-format-")
        try {
            val own = TexRun(workspace, rootDir, dir, disposal, System.currentTimeMillis() + timeLimitMs)
            own.formats = target.folder
            return dump(own, request, target)
        } finally {
            TikzIo.deleteRecursively(dir)
        }
    }

    private fun dump(run: TexRun, request: TexFormatRequest, target: Target): Boolean {
        Files.writeString(run.dir.resolve(request.dumpFile), "${request.preamble}\\dump\n")
        val result = run.process(
            listOf(
                request.program, "-ini", "-jobname=${target.name}", "-output-directory=${run.dir}", "-interaction=nonstopmode",
                "-halt-on-error", "-no-shell-escape", "-recorder", "&${request.program}", request.dumpFile,
            ),
        )
        if (result.startError) return false
        val dumped = run.dir.resolve("${target.name}.fmt")
        if (!result.succeeded || !Files.exists(dumped)) {
            TikzIo.writeAtomic(target.failed, ByteArray(0))
            return false
        }
        Files.createDirectories(target.folder)
        // Another window may read the folder meanwhile: the format appears complete or not at all.
        val partial = target.folder.resolve("${target.name}.${run.dir.fileName}.tmp")
        Files.copy(dumped, partial, StandardCopyOption.REPLACE_EXISTING)
        Files.move(partial, target.file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        val recorded = buildJsonArray {
            for (file in inputsOf(run, run.dir.resolve("${target.name}.fls"), request.ignored)) {
                val stamp = stamp(file) ?: continue
                addJsonArray {
                    add(file.toString())
                    add(stamp)
                }
            }
        }
        TikzIo.writeAtomic(target.inputs, recorded.toString().toByteArray())
        prune(target.folder)
        return true
    }

    /**
     * The files a dump read. They include what the preamble loads that is not part of the hash, such as a class or a
     * TikZ library of the project.
     */
    private fun inputsOf(run: TexRun, recorder: Path, ignored: Set<Path>): Set<Path> {
        val text = TikzIo.readBytes(recorder)?.toString(Charsets.UTF_8) ?: return emptySet()
        // The files of this compile are gone after it.
        val own = setOf(run.dir, runCatching { run.dir.toRealPath() }.getOrDefault(run.dir))
        return text.lineSequence().filter { it.startsWith("INPUT ") }
            .mapNotNull {
                try {
                    run.rootDir.resolve(it.removePrefix("INPUT ")).normalize()
                } catch (_: InvalidPathException) {
                    null
                }
            }
            .filter { file -> file !in ignored && own.none { file.startsWith(it) } }
            .toSet()
    }

    private fun stamp(file: Path): String? = try {
        "${Files.getLastModifiedTime(file).toMillis()}:${Files.size(file)}"
    } catch (_: IOException) {
        null
    }

    private fun unchanged(inputs: Path): Boolean = try {
        Json.parseToJsonElement(Files.readString(inputs)).jsonArray.all {
            val (file, stamp) = it.jsonArray.map { part -> part.jsonPrimitive.content }
            stamp(Path.of(file)) == stamp
        }
    } catch (_: IOException) {
        false
    } catch (_: RuntimeException) {
        false
    }

    private fun prune(folder: Path) {
        val formats = folder.toFile().listFiles { f -> f.name.endsWith(".fmt") } ?: return
        for (old in formats.sortedByDescending { it.lastModified() }.drop(KEPT_FORMATS)) {
            old.delete()
            File(old.path.removeSuffix(".fmt") + ".inputs.json").delete()
        }
    }

    private companion object {
        const val KEPT_FORMATS = 8
    }
}
