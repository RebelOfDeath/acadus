package io.acadus.engine.slides

import com.intellij.util.concurrency.AppExecutorUtil
import io.acadus.engine.latex.TexFailed
import io.acadus.engine.latex.TexFailure
import io.acadus.engine.latex.TexFormat
import io.acadus.engine.latex.TexFormatRequest
import io.acadus.engine.latex.TexFormats
import io.acadus.engine.latex.TexProblem
import io.acadus.engine.latex.TexRun
import io.acadus.engine.latex.texGuarded
import io.acadus.engine.tikz.TikzCancel
import io.acadus.engine.tikz.TikzContext
import io.acadus.engine.tikz.TikzContextService
import io.acadus.engine.tikz.TikzGraphicsService
import io.acadus.engine.tikz.TikzIo
import io.acadus.engine.tikz.TikzTex
import io.acadus.engine.tikz.TikzWorkspace
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.InvalidPathException
import java.nio.file.Path
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executor

/** What TeX reads for a deck, as the page marked it. Line numbers of both parts are the document's. */
data class MarkedSource(/** Up to `\begin{document}`, without it. */ val preamble: String, /** The rest. */ val body: String)

/**
 * [SLIDE]: one slide, compiled once with the auxiliary files of the last deck. [DECK]: all slides, as often as
 * references need. [LAYER]: all slides with a part hidden, for an export.
 */
enum class SlideScope(val id: String) {
    SLIDE("slide"), DECK("deck"), LAYER("layer");

    companion object {
        fun of(id: String?): SlideScope? = entries.firstOrNull { it.id == id }
    }
}

/** A slide that is taller than the page. */
data class OverfullBox(/** Line in the document (from 1), usually that of `\end{frame}`. */ val line: Int, /** In cm. */ val cm: Double)

/** [marks] is what the marks wrote, for the page's `parseMarks`. */
class CompiledSlides(val pdf: ByteArray, val marks: String, val overfull: List<OverfullBox>)

sealed interface SlideCompile {
    class Done(val slides: CompiledSlides, val durationMs: Long) : SlideCompile

    /** [partial] holds the pages TeX made in spite of the errors. */
    class Failed(val failure: TexFailure, val partial: CompiledSlides? = null) : SlideCompile
}

/**
 * Compiles marked copies of a deck. The copies and all files TeX writes stay in a temporary folder. Port of
 * `core/src/slides/SlideCompileService.ts`, with the same safety rules.
 */
class SlideCompileService(
    private val workspace: TikzWorkspace,
    private val contexts: TikzContextService,
    private val cacheDir: Path,
    private val timeLimitMs: Long? = null,
    background: Executor = AppExecutorUtil.getAppExecutorService(),
) {
    private val running = ConcurrentHashMap<Triple<SlideScope, String, Path>, TikzCancel>()
    private val auxiliary = ConcurrentHashMap<Path, Auxiliary>()
    private val formats = TexFormats(workspace, cacheDir, shared = true, background = background)

    private class Auxiliary(
        /** By extension. */
        val files: Map<String, String>,
        /** Hash of what the bibliography was made from. */
        val bibliography: String?,
    )

    private class Job(
        val scope: SlideScope,
        val file: Path,
        val source: String,
        val context: TikzContext,
        val program: String,
        val preamble: String,
        val body: String,
        val values: String,
    )

    /**
     * Runs TeX. A newer call for the same file, scope and lane cancels an older one. [source] is the text of [file].
     *
     * @param lane who asks, when compiles of one scope may run side by side.
     */
    fun compile(file: Path, source: String, marked: MarkedSource, scope: SlideScope, lane: String = ""): SlideCompile {
        val key = Triple(scope, lane, file)
        val cancel = TikzCancel()
        running.put(key, cancel)?.cancel()
        val started = System.currentTimeMillis()
        return try {
            texGuarded({ SlideCompile.Failed(it) }) {
                val (pages, failure) = run(prepare(file, source, marked, scope), cancel)
                if (failure != null) SlideCompile.Failed(failure, pages)
                else SlideCompile.Done(pages!!, System.currentTimeMillis() - started)
            }
        } finally {
            running.remove(key, cancel)
        }
    }

    fun dispose() {
        running.values.forEach { it.cancel() }
        running.clear()
        formats.dispose()
    }

    private fun prepare(file: Path, source: String, marked: MarkedSource, scope: SlideScope): Job {
        val context = contexts.contextFor(file, source)
        val unicode = TexRun.unicodeProgram(
            workspace, "${context.preamble}\n$source", TikzTex.stripComments("${context.inlined}\n$source"),
        )
        return Job(
            scope, file, source, context, unicode ?: "pdflatex", "${marked.preamble.trimEnd()}\n", marked.body,
            "${workspace.values(context.rootDir).second.trimEnd()}\n$VALUE_MACRO",
        )
    }

    private fun run(job: Job, cancel: TikzCancel): Pair<CompiledSlides?, TexFailure?> {
        val limit = timeLimitMs ?: if (job.scope == SlideScope.SLIDE) SLIDE_LIMIT_MS else DECK_LIMIT_MS
        val dir = Files.createTempDirectory("acadus-slides-")
        try {
            val run = TexRun(workspace, job.context.rootDir, dir, cancel, System.currentTimeMillis() + limit)
            Files.writeString(dir.resolve(PREAMBLE), job.preamble)
            Files.writeString(dir.resolve(BODY), job.body)
            Files.writeString(dir.resolve(VALUES), job.values)
            var format = format(run, job)
            val known = load(job.file)

            var result = pass(run, job, format, known.files)
            // An error outside the document may come from old auxiliary files or from the dumped preamble.
            if (result.failure != null && !result.inDocument && known.files.isNotEmpty()) result = pass(run, job, format, emptyMap())
            if (result.failure != null && !result.inDocument && format != null) {
                val dumped = format
                format = null
                result = pass(run, job, null, emptyMap())
                if (result.failure == null) TikzIo.writeAtomic(dumped.failed, ByteArray(0))
            }

            var before = result.seeds
            var bibliography = known.bibliography
            var passes = 1
            while (job.scope != SlideScope.SLIDE && result.failure == null) {
                val (key, bbl) = bibliography(run, job, bibliography, result.files)
                bibliography = key
                val files = if (bbl == null) result.files else result.files + ("bbl" to bbl)
                if (same(before, files) || passes >= MAX_PASSES) break
                before = files
                result = pass(run, job, format, files)
                passes++
            }
            // The files of a failed compile are better than none, for page counts and the outline.
            if (job.scope == SlideScope.DECK && result.pages && (result.failure == null || known.files.isEmpty())) {
                save(job.file, Auxiliary(result.files, bibliography))
            }

            val pdf = if (result.pages) TikzIo.readBytes(dir.resolve("$JOB.pdf"))?.takeIf { it.isNotEmpty() } else null
            val pages = pdf?.let { CompiledSlides(it, read(dir, "marks").orEmpty(), overfullBoxes(result.output)) }
            if (pages == null && result.failure == null) {
                throw TexFailed(TexFailure("failed", listOf(TexProblem("TeX produced no page for this deck.")), result.output.takeLast(LOG_TAIL)))
            }
            return pages to result.failure
        } finally {
            TikzIo.deleteRecursively(dir)
        }
    }

    private fun format(run: TexRun, job: Job): TexFormat? {
        if (job.program != "pdflatex") return null
        // Values are read again after the format is loaded, so a new number does not need a new format.
        val values = workspace.valuesFiles(job.context.rootDir).toSet()
        return formats.formatFor(
            run,
            TexFormatRequest(
                "pdflatex", job.preamble,
                listOf(job.context.rootDir.toString()) + job.context.dependencies.filter { it.file !in values }.map { it.content },
                DUMP, values,
            ),
        )
    }

    private class Pass(
        val failure: TexFailure?,
        /** TeX named a line of the document in an error. */
        val inDocument: Boolean,
        val output: String,
        val seeds: Map<String, String>,
        val files: Map<String, String>,
        val pages: Boolean,
    )

    private fun read(dir: Path, extension: String): String? =
        TikzIo.readBytes(dir.resolve("$JOB.$extension"))?.toString(Charsets.UTF_8)

    /** One run of TeX with the auxiliary files [seeds]. */
    private fun pass(run: TexRun, job: Job, format: TexFormat?, seeds: Map<String, String>): Pass {
        val dir = run.dir
        for (extension in AUXILIARY) {
            val file = dir.resolve("$JOB.$extension")
            seeds[extension]?.let { Files.writeString(file, it) } ?: Files.deleteIfExists(file)
        }
        Files.deleteIfExists(dir.resolve("$JOB.pdf"))
        Files.deleteIfExists(dir.resolve("$JOB.marks"))
        Files.writeString(dir.resolve("$JOB.tex"), "${if (format == null) "\\input{$PREAMBLE}" else ""}\\input{$VALUES}\\input{$BODY}\n")
        val result = run.process(
            listOf(job.program) + listOfNotNull(format?.let { "-fmt=${it.name}" }) + listOf(
                "-output-directory=$dir", "-jobname=$JOB", "-interaction=nonstopmode", "-file-line-error", "-no-shell-escape", "$JOB.tex",
            ),
        )
        if (result.startError) throw TexFailed.noProgram(job.program, "the slides")
        val files = AUXILIARY.mapNotNull { extension -> read(dir, extension)?.let { extension to it } }.toMap()
        val pdf = dir.resolve("$JOB.pdf")
        val pages = Files.isRegularFile(pdf) && Files.size(pdf) > 0
        if (result.succeeded) return Pass(null, false, result.stdout, seeds, files, pages)
        val (problems, inDocument) = slideProblems(result.stdout, job.context.ownPreamble, job.context.rootFile, job.source)
        val failure = TexFailure(
            "failed",
            problems.ifEmpty { listOf(TexProblem("TeX stopped without a message.")) },
            (read(dir, "log") ?: result.stdout).takeLast(LOG_TAIL),
        )
        return Pass(failure, inDocument, result.stdout, seeds, files, pages)
    }

    /**
     * Runs BibTeX or biber when the citations or the `.bib` files changed since [known]. Returns the new hash of these
     * and the bibliography. Without the program, keys show.
     */
    private fun bibliography(run: TexRun, job: Job, known: String?, files: Map<String, String>): Pair<String?, String?> {
        val bcf = read(run.dir, "bcf")
        val wanted = files["aux"].orEmpty().split('\n').filter { CITED.containsMatchIn(it) }
        if (bcf == null && wanted.none { it.startsWith("\\bibdata") }) return null to null
        val databases = if (bcf == null) wanted.flatMap { DATABASES.find(it)?.groupValues?.get(1)?.split(',').orEmpty() }
        else BIBER_DATABASE.findAll(bcf).map { it.groupValues[1] }.toList()
        val content = databases.map { name ->
            val file = try {
                job.context.rootDir.resolve(if (name.endsWith(".bib")) name else "$name.bib")
            } catch (_: InvalidPathException) {
                null
            }
            file?.let { TikzIo.readBytes(it) } ?: ByteArray(0)
        }
        val separated = content.flatMap { listOf(byteArrayOf(0), it) }.toTypedArray()
        val key = TikzGraphicsService.sha((bcf ?: wanted.joinToString("\n")).toByteArray(), *separated)
        if (key == known && files["bbl"] != null) return key to null
        val search = "${job.context.rootDir}${File.pathSeparator}"
        val paths = mapOf("BIBINPUTS" to search, "BSTINPUTS" to search)
        if (bcf == null) run.process(listOf("bibtex", JOB), run.dir, paths)
        else run.process(
            listOf("biber", "--quiet", "--input-directory=${run.dir}", "--output-directory=${run.dir}", JOB), job.context.rootDir, paths,
        )
        return key to read(run.dir, "bbl")
    }

    // The auxiliary files are kept on disk too, so that the first slide of the next session has its page numbers.
    private fun auxiliaryFile(file: Path): Path =
        cacheDir.resolve("aux").resolve("${TikzGraphicsService.sha(file.toString().toByteArray()).take(24)}.json")

    private fun load(file: Path): Auxiliary = auxiliary[file] ?: try {
        val read = Json.parseToJsonElement(Files.readString(auxiliaryFile(file))).jsonObject
        val files = read.getValue("files").jsonObject.filterKeys { it in AUXILIARY }.mapValues { it.value.jsonPrimitive.content }
        Auxiliary(files, read["bibliography"]?.jsonPrimitive?.contentOrNull).also { auxiliary[file] = it }
    } catch (_: IOException) {
        Auxiliary(emptyMap(), null)
    } catch (_: RuntimeException) {
        Auxiliary(emptyMap(), null)
    }

    private fun save(file: Path, found: Auxiliary) {
        val known = auxiliary.put(file, found)
        if (known != null && known.bibliography == found.bibliography && same(known.files, found.files)) return
        try {
            val target = auxiliaryFile(file)
            val json = buildJsonObject {
                put("files", buildJsonObject { found.files.forEach { (extension, text) -> put(extension, text) } })
                found.bibliography?.let { put("bibliography", it) }
            }
            TikzIo.writeAtomic(target, json.toString().toByteArray())
            target.parent.toFile().listFiles { f -> f.name.endsWith(".json") }.orEmpty()
                .sortedByDescending { it.lastModified() }.drop(KEPT_DECKS).forEach { it.delete() }
        } catch (_: IOException) {
            // The copy in memory serves this session.
        }
    }

    companion object {
        private const val PREAMBLE = "acadus-slides-preamble.tex"
        private const val DUMP = "acadus-slides-dump.tex"
        private const val BODY = "acadus-slides-body.tex"
        private const val VALUES = "acadus-slides-values.tex"
        private const val JOB = "acadus-slides"
        private const val SLIDE_LIMIT_MS = 60_000L
        private const val DECK_LIMIT_MS = 240_000L
        private const val LOG_TAIL = 6000
        private const val MAX_PASSES = 5
        private const val KEPT_DECKS = 40
        private const val PT_PER_CM = 28.4527559

        /** What one compile leaves for the next: labels, page counts, the outline and the bibliography. */
        private val AUXILIARY = listOf("aux", "nav", "toc", "snm", "out", "bbl")

        /** A value that is not generated yet shows as `??`, also when the deck does not load `acadus.sty`. */
        private const val VALUE_MACRO =
            "\\providecommand{\\acadusvalue}[1]{}\\renewcommand{\\acadusvalue}[1]{\\ifcsname acadus@#1\\endcsname" +
                "\\csname acadus@#1\\endcsname\\else\\textbf{??}\\fi}\n"

        private val CITED = Regex("""^\\(citation|bibdata|bibstyle)\b""")
        private val DATABASES = Regex("""^\\bibdata\{([^}]*)\}""")
        private val BIBER_DATABASE = Regex("""<bcf:datasource[^>]*>([^<]*)<""")
        private val OVERFULL = Regex("""^Overfull \\vbox \(([\d.]+)pt too high\) detected at line (\d+)""", RegexOption.MULTILINE)

        private fun same(a: Map<String, String>, b: Map<String, String>): Boolean =
            AUXILIARY.all { a[it].orEmpty() == b[it].orEmpty() }

        /** The errors of a deck, with the document's line numbers, and whether one is in the document. */
        fun slideProblems(
            output: String,
            ownPreamble: Boolean,
            rootFile: Path?,
            source: String = "",
        ): Pair<List<TexProblem>, Boolean> {
            var inDocument = false
            val problems = TexRun.texErrors(output) { name, line, message, after ->
                when {
                    name == BODY -> {
                        inDocument = true
                        inFrame(source, line, message, after.firstOrNull().orEmpty())
                    }
                    name == PREAMBLE || name == DUMP -> when {
                        ownPreamble -> TexProblem(message, line)
                        rootFile != null -> TexProblem("In the preamble of ${rootFile.fileName}: $message")
                        else -> TexProblem(message)
                    }
                    // Beamer copies the body of a fragile frame to a file of its own and reads that.
                    name == "$JOB.vrb" -> {
                        inDocument = true
                        TexProblem("In line $line of a fragile slide: $message")
                    }
                    name.startsWith("$JOB.") -> TexProblem(message)
                    else -> TexProblem("In $name, line $line: $message")
                }
            }
            return problems to inDocument
        }

        private val READING = Regex("""^<(?:argument|recently read|to be read again)>(.*)$""")
        private val LAST_COMMAND = Regex("""(\\[A-Za-z@]+)\s*$""")
        private val FRAME_BEGIN = Regex("""\\begin\s*\{frame\}""")
        private val FRAME_END = Regex("""\\end\s*\{frame\}""")

        /**
         * Beamer reads a frame as a whole, so TeX names the line of `\end{frame}` for every error in it. The text TeX
         * was reading ([read], which it writes below the error) leads to the line itself when it stands once in the
         * frame.
         */
        private fun inFrame(source: String, line: Int, message: String, read: String): TexProblem {
            val command = LAST_COMMAND.find(read)?.groupValues?.get(1)
            val said = if (message == "Undefined control sequence." && command != null) "Undefined control sequence $command." else message
            val lines = source.split('\n')
            val context = READING.find(read)?.groupValues?.get(1)?.trimEnd()
            val end = line - 1
            if (context == null || !FRAME_END.containsMatchIn(lines.getOrNull(end).orEmpty())) return TexProblem(said, line)
            var start = end
            while (start > 0 && !FRAME_BEGIN.containsMatchIn(lines[start])) start--
            for (length in minOf(40, context.length) downTo 3) {
                val piece = context.takeLast(length).trim()
                val found = (start..end).filter { piece in lines[it] }
                if (found.size == 1) return TexProblem(said, found[0] + 1)
                if (found.size > 1) break
            }
            return TexProblem(said, line)
        }

        /** The frames that TeX found too tall, by the line it names. */
        fun overfullBoxes(output: String): List<OverfullBox> {
            val found = LinkedHashMap<Int, Double>()
            for (match in OVERFULL.findAll(output)) {
                val height = match.groupValues[1].toDoubleOrNull() ?: continue
                found.merge(match.groupValues[2].toInt(), height / PT_PER_CM, ::maxOf)
            }
            return found.map { (line, cm) -> OverfullBox(line, Math.round(cm * 100) / 100.0) }
        }
    }
}
