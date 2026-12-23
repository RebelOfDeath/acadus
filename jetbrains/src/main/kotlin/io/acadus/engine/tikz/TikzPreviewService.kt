package io.acadus.engine.tikz

import java.io.IOException
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap

data class TikzProblem(val message: String, /** Line in the document (from 1), when TeX named one. */ val line: Int? = null)

sealed interface TikzCompile {
    class Done(val data: ByteArray, val durationMs: Long) : TikzCompile

    /** [kind] is `no-tex`, `cancelled` (a newer preview replaced this one) or `failed`. */
    data class Failed(val kind: String, val problems: List<TikzProblem>, val log: String? = null) : TikzCompile
}

/** Compiles one picture with TeX. Port of `core/src/tikz/TikzPreviewService.ts`, with the same safety rules. */
class TikzPreviewService(
    private val workspace: TikzWorkspace,
    private val contexts: TikzContextService,
    private val graphics: TikzGraphicsService,
    private val timeLimitMs: Long = TIME_LIMIT_MS,
) {
    private val running = ConcurrentHashMap<Path, TikzCancel>()
    private val versions = ConcurrentHashMap<String, String>()

    private class Cancelled : RuntimeException()
    private class Failure(val failed: TikzCompile.Failed) : RuntimeException()

    /** Everything one compile needs, worked out before a program runs. */
    private class Job(
        val context: TikzContext,
        val preamble: String,
        val definitions: String,
        val picture: String,
        /** The values file, part of the format's identity because `acadus.sty` reads it while dumping. */
        val values: String,
        /** The program the preamble or a setting asks for, when it is not pdfTeX. */
        val unicode: String?,
        /** The picture includes a file that only pdfTeX reads without outside programs. */
        val needsPdf: Boolean,
    )

    /** The SVG TeX makes of one picture. A newer call for the same file cancels an older one. */
    fun preview(file: Path, source: String, figureIndex: Int): TikzCompile {
        val cancel = TikzCancel()
        running.put(file, cancel)?.cancel()
        return try {
            compile(file, source, figureIndex, "svg", cancel)
        } finally {
            running.remove(file, cancel)
        }
    }

    /** The picture as `pdf`, `svg`, `png` or `tex`. The caller writes it where the person chose. */
    fun export(file: Path, source: String, figureIndex: Int, format: String): TikzCompile =
        if (format == "tex") guarded { standalone(prepare(file, source, figureIndex)).toByteArray() }
        else compile(file, source, figureIndex, format, TikzCancel())

    fun dispose() {
        running.values.forEach { it.cancel() }
        running.clear()
    }

    private fun guarded(work: () -> ByteArray): TikzCompile {
        val started = System.currentTimeMillis()
        return try {
            val data = work()
            TikzCompile.Done(data, System.currentTimeMillis() - started)
        } catch (_: Cancelled) {
            TikzCompile.Failed("cancelled", emptyList())
        } catch (e: Failure) {
            e.failed
        } catch (e: IOException) {
            TikzCompile.Failed("failed", listOf(TikzProblem(e.message ?: e.toString())))
        }
    }

    private fun failed(message: String, kind: String = "failed") = Failure(TikzCompile.Failed(kind, listOf(TikzProblem(message))))

    private fun prepare(file: Path, source: String, figureIndex: Int): Job {
        val context = contexts.contextFor(file, source)
        val pictures = TikzTex.findPictures(source)
        val picture = pictures.getOrNull(figureIndex) ?: throw failed("The document has no TikZ picture.")
        val from = if (context.ownPreamble) TikzTex.documentStart(source) else 0
        val definitions = TikzTex.collectDefinitions(source, pictures.map { TikzTex.Span(it.from, it.to) })
            .filter { it.from >= from && it.to <= picture.from }

        val (values, content) = workspace.values(context.rootDir)
        fun substitute(text: String) = TikzValues.substitute(text, values)

        var preamble = context.preamble.trimEnd()
        if (!TikzTex.stripComments(preamble).contains("\\documentclass")) preamble = "\\documentclass{article}\\usepackage{amsmath}"
        // `standalone` crops by itself and would fight the cropping done here.
        preamble = STANDALONE_CLASS.replaceFirst(preamble, "$1{article}")
        val pictureText = substitute(TikzTex.keepLines(source, listOf(TikzTex.Span(picture.from, picture.to))))
        val definitionsText = substitute(TikzTex.keepLines(source, definitions.map { TikzTex.Span(it.from, it.to) }))
        val code = TikzTex.stripComments("${context.inlined}\n$preamble")
        fun loads(name: String) = Regex(
            """\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{[^}]*(?<![\w-])(?:$name)(?![\w-])""",
        ).containsMatchIn(code)
        val needed = mutableListOf<String>()
        if (!loads("tikz|pgfplots")) needed.add("\\usepackage{tikz}")
        val names = TikzTex.graphicsNames("$definitionsText\n$pictureText")
        if (names.isNotEmpty() && !loads("graphicx")) needed.add("\\usepackage{graphicx}")
        if (needed.isNotEmpty()) preamble += "\n" + needed.joinToString("")

        val needsPdf = names.any { name ->
            val found = graphics.locate(file, name, source)
            found !is TikzGraphicLocation.Found || !found.file.toString().endsWith(".eps", ignoreCase = true)
        }
        return Job(context, preamble, definitionsText, pictureText, content, unicodeProgram(context, source), needsPdf)
    }

    private fun unicodeProgram(context: TikzContext, source: String): String? {
        MAGIC.find("${context.preamble}\n$source")?.let { return it.groupValues[1].lowercase() }
        workspace.unicodeEngine()?.let { return it }
        return if (NEEDS_LUA.containsMatchIn(TikzTex.stripComments("${context.inlined}\n$source"))) "lualatex" else null
    }

    private fun compile(file: Path, source: String, figureIndex: Int, format: String, cancel: TikzCancel): TikzCompile = guarded {
        val job = prepare(file, source, figureIndex)
        val dir = Files.createTempDirectory("acadus-tikz-")
        try {
            val run = Run(job, dir, cancel, System.currentTimeMillis() + timeLimitMs)
            run.installStyles()
            typesetPicture(run, format)
        } finally {
            TikzIo.deleteRecursively(dir)
        }
    }

    private fun typesetPicture(run: Run, format: String): ByteArray {
        val job = run.job
        val dir = run.dir
        // latex and dvisvgm are the faster way to SVG. pdfTeX reads PDF, PNG and JPG files by itself.
        if (format == "svg" && !job.needsPdf && job.unicode == null) {
            val dvi = typeset(run, "latex")
            if (dvi != null) {
                val out = dir.resolve("picture.svg")
                val converted = run.process(
                    listOf("dvisvgm", "--page=1", "--no-fonts", "--exact", "--bbox=min", "--output=$out", dvi.toString()),
                    job.context.rootDir,
                )
                if (converted.succeeded) TikzIo.readBytes(out)?.let { return it }
            }
        }
        val program = job.unicode ?: "pdflatex"
        val pdf = typeset(run, program)
            ?: throw failed("$program was not found. Install a TeX distribution to see the compiled picture.", "no-tex")
        if (format == "pdf") return Files.readAllBytes(pdf)
        val out = dir.resolve("picture.$format")
        val commands = if (format == "svg") {
            listOf(
                listOf("pdftocairo", "-svg", "-f", "1", "-l", "1", pdf.toString(), out.toString()),
                listOf("dvisvgm", "--pdf", "--no-fonts", "--output=$out", pdf.toString()),
            )
        } else {
            listOf(listOf("pdftocairo", "-png", "-r", "300", "-singlefile", "-transp", pdf.toString(), out.toString().removeSuffix(".png")))
        }
        for (argv in commands) {
            if (!run.process(argv, job.context.rootDir).succeeded) continue
            TikzIo.readBytes(out)?.let { return it }
        }
        throw failed("Turning the compiled picture into an image needs pdftocairo (part of poppler).", "no-tex")
    }

    /**
     * Runs TeX once and returns the DVI or PDF file, or null when the program is not installed. A TeX error
     * throws with the lines of the document.
     */
    private fun typeset(run: Run, program: String): Path? {
        val job = run.job
        val dir = run.dir
        val dviMode = program == "latex"
        val header = "\\PassOptionsToPackage{draft}{hyperref}" + if (dviMode) {
            "\\def\\pgfsysdriver{pgfsys-dvisvgm.def}" +
                listOf("graphicx", "graphics", "xcolor", "color").joinToString("") { "\\PassOptionsToPackage{dvisvgm}{$it}" }
        } else ""
        // The header shares line 1 with the preamble, so the preamble's line numbers stay the document's.
        val preamble = "$header${job.preamble}\n"
        Files.writeString(dir.resolve(PREAMBLE), preamble)
        Files.writeString(dir.resolve(DEFINITIONS), job.definitions)
        Files.writeString(dir.resolve(PICTURE), job.picture)
        val output = dir.resolve("$JOB.${if (dviMode) "dvi" else "pdf"}")

        val format = if (program == "latex" || program == "pdflatex") formatFor(run, program, preamble) else null
        fun attempt(name: String?): TikzProcessResult {
            Files.writeString(dir.resolve("$JOB.tex"), body(name == null))
            Files.deleteIfExists(output)
            return run.process(
                listOf(program) + listOfNotNull(name?.let { "-fmt=$it" }) + listOf(
                    "-output-directory=$dir", "-jobname=$JOB", "-interaction=nonstopmode", "-halt-on-error",
                    "-file-line-error", "-no-shell-escape", "$JOB.tex",
                ),
                job.context.rootDir,
            )
        }

        var result = attempt(format?.name)
        if (result.startError) return null
        var problems = problemsOf(run, result)
        // An error that is not the picture's may come from the dumped preamble: compile it in full instead.
        if (format != null && !result.succeeded && problems.none { it.line != null }) {
            result = attempt(null)
            if (result.succeeded) TikzIo.writeAtomic(format.failed, ByteArray(0))
            problems = problemsOf(run, result)
        }
        if (result.succeeded && Files.exists(output)) return output
        val log = TikzIo.readBytes(dir.resolve("$JOB.log"))?.toString(Charsets.UTF_8) ?: result.stdout
        throw Failure(
            TikzCompile.Failed(
                "failed",
                problems.ifEmpty { listOf(TikzProblem("TeX produced no page for this picture.")) },
                log.takeLast(LOG_TAIL),
            ),
        )
    }

    private fun problemsOf(run: Run, result: TikzProcessResult): List<TikzProblem> =
        // The terminal output is not wrapped as often as the log is.
        if (result.succeeded) emptyList() else texProblems(result.stdout, run.job.context.ownPreamble, run.job.context.rootFile)

    private fun version(program: String): String = versions.getOrPut(program) {
        workspace.processes.run(listOf(program, "--version"), workspace.root, emptyMap(), 10_000, TikzCancel())
            .stdout.lineSequence().firstOrNull() ?: ""
    }

    private class Format(val name: String, val failed: Path)

    /**
     * The preamble dumped as a TeX format, which halves the time of a compile. Kept by the hash of everything
     * the preamble reads. Null when this preamble cannot be dumped.
     */
    private fun formatFor(run: Run, program: String, preamble: String): Format? {
        val folder = workspace.cacheDir.resolve("formats")
        val hash = MessageDigest.getInstance("SHA-256")
        val parts = listOf(program, version(program), preamble, run.job.values, run.styles) + run.job.context.dependencies.map { it.content }
        for (part in parts) {
            hash.update(part.toByteArray())
            hash.update(0)
        }
        val name = "acadus-" + hash.digest().joinToString("") { "%02x".format(it) }.substring(0, 24)
        val file = folder.resolve("$name.fmt")
        val failed = folder.resolve("$name.failed")
        if (Files.exists(failed)) return null
        run.formats = folder
        if (Files.exists(file)) return Format(name, failed)

        Files.writeString(run.dir.resolve(DUMP), "$preamble\\dump\n")
        val result = run.process(
            listOf(
                program, "-ini", "-jobname=$name", "-output-directory=${run.dir}", "-interaction=nonstopmode",
                "-halt-on-error", "-no-shell-escape", "&$program", DUMP,
            ),
            run.job.context.rootDir,
        )
        if (result.startError) return null
        val dumped = run.dir.resolve("$name.fmt")
        if (!result.succeeded || !Files.exists(dumped)) {
            TikzIo.writeAtomic(failed, ByteArray(0))
            return null
        }
        Files.createDirectories(folder)
        // Another window may read the folder meanwhile: the format appears complete or not at all.
        val partial = folder.resolve("$name.${run.dir.fileName}.tmp")
        Files.copy(dumped, partial, StandardCopyOption.REPLACE_EXISTING)
        Files.move(partial, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        prune(folder)
        return Format(name, failed)
    }

    private fun prune(folder: Path) {
        val formats = folder.toFile().listFiles { f -> f.name.endsWith(".fmt") } ?: return
        formats.sortedByDescending { it.lastModified() }.drop(KEPT_FORMATS).forEach { it.delete() }
    }

    /** The programs of one compile: shared time limit, cancellation and search paths. */
    private inner class Run(val job: Job, val dir: Path, private val cancel: TikzCancel, private val deadline: Long) {
        /** Folder of dumped formats, once one is in use. */
        var formats: Path? = null
        var styles: String = ""
            private set

        /** `acadus.sty` for `\acadusvalue`, next to the picture, where TEXINPUTS looks first. */
        fun installStyles() {
            val text = StringBuilder()
            for (name in listOf("acadus.sty", "acadus-values.sty")) {
                val bytes = TikzPreviewService::class.java.getResourceAsStream("/latex/$name")?.use { it.readBytes() } ?: continue
                Files.write(dir.resolve(name), bytes)
                text.append(bytes.toString(Charsets.UTF_8))
            }
            styles = text.toString()
        }

        fun process(argv: List<String>, cwd: Path): TikzProcessResult {
            if (cancel.isCancelled) throw Cancelled()
            val remaining = deadline - System.currentTimeMillis()
            if (remaining <= 0) throw failed(TOO_LONG)
            val separator = java.io.File.pathSeparator
            val env = buildMap {
                // TeX wraps its output at 79 characters, which would split file names and messages.
                put("max_print_line", "2000")
                put("error_line", "254")
                put("half_error_line", "238")
                // The trailing separator keeps TeX's own search path.
                put("TEXINPUTS", listOf(dir.toString(), ".", "").joinToString(separator))
                formats?.let { put("TEXFORMATS", "$it$separator") }
            }
            val result = workspace.processes.run(argv, cwd, env, remaining, cancel)
            if (result.cancelled || cancel.isCancelled) throw Cancelled()
            if (result.timedOut) throw failed(TOO_LONG)
            // Not permitted to start, as in an untrusted project: say that, not that the program is missing.
            result.refusal?.let { throw failed(it) }
            return result
        }
    }

    companion object {
        private const val PICTURE = "acadus-tikz-picture.tex"
        private const val DEFINITIONS = "acadus-tikz-definitions.tex"
        private const val PREAMBLE = "acadus-tikz-preamble.tex"
        private const val DUMP = "acadus-tikz-dump.tex"
        private const val JOB = "acadus-tikz-preview"
        private const val TIME_LIMIT_MS = 60_000L
        private const val TOO_LONG = "TeX took too long and was stopped."
        private const val LOG_TAIL = 6000
        private const val KEPT_FORMATS = 8
        private val STANDALONE_CLASS = Regex("""(\\documentclass\s*(?:\[[^\]]*\])?\s*)\{standalone\}""")
        private val MAGIC = Regex("""%\s*!TEX\s+(?:TS-)?program\s*=\s*(lualatex|xelatex)""", RegexOption.IGNORE_CASE)
        private val NEEDS_LUA = Regex(
            """\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^}]*\b(fontspec|unicode-math|polyglossia|luacode|luatexbase)\b|\\directlua|\\usetikzlibrary\s*\{[^}]*graphdrawing""",
        )

        /** Packages that change how a picture looks, kept in the standalone export. Layout and venue packages are not. */
        private val STANDALONE_PACKAGES = Regex(
            """amsmath|amssymb|amsfonts|mathtools|bm|bbm|dsfont|xcolor|color|graphicx|tikz[\w-]*|pgf[\w-]*|fontenc|inputenc|times|helvet|courier|mathptmx|newtxtext|newtxmath|libertine|lmodern|siunitx|nicefrac|array|multirow|booktabs|fontspec|unicode-math""",
        )

        /** The document TeX compiles: the picture in a box, shipped out at exactly its size. */
        private fun body(withPreamble: Boolean): String = (
            listOfNotNull(if (withPreamble) "\\input{$PREAMBLE}" else null) + listOf(
                "\\begin{document}",
                "\\providecommand{\\acadusvalue}[1]{\\textbf{??}}",
                // icml2026.sty warns at the end of a document that never printed the affiliations, and the warning
                // does not survive the shipout below.
                "\\ifcsname icml@noticeprintedtrue\\endcsname\\csname icml@noticeprintedtrue\\endcsname\\fi",
                "\\ifdefined\\tikzexternaldisable\\tikzexternaldisable\\fi",
                "\\input{$DEFINITIONS}",
                "\\newbox\\acadustikzbox",
                "\\setbox\\acadustikzbox\\hbox{\\input{$PICTURE}\\unskip}",
                "\\dimen0=\\dimexpr\\wd\\acadustikzbox+4pt\\relax",
                "\\dimen2=\\dimexpr\\ht\\acadustikzbox+\\dp\\acadustikzbox+4pt\\relax",
                "\\ifdefined\\pdfpagewidth\\pdfpagewidth=\\dimen0 \\pdfpageheight=\\dimen2 \\fi",
                "\\ifdefined\\pagewidth\\pagewidth=\\dimen0 \\pageheight=\\dimen2 \\fi",
                "\\hoffset=-1in \\voffset=-1in",
                "\\shipout\\vbox{\\kern2pt\\hbox{\\kern2pt\\box\\acadustikzbox}}",
                "\\end{document}",
                "",
            )
        ).joinToString("\n")

        private val LOCATED = Regex("""^(.*?\.(?:tex|sty|cls|def|cfg|code\.tex|tikz)):(\d+): (.*)$""")
        private val BARE = Regex("""^! (.*)$""")
        private val FATAL = Regex("""^ ?==> Fatal error|^Emergency stop""")

        /** The errors of a TeX run made with `-file-line-error`, with the document's line numbers. */
        fun texProblems(output: String, ownPreamble: Boolean, rootFile: Path?): List<TikzProblem> {
            val lines = output.lines()
            val problems = mutableListOf<TikzProblem>()
            val seen = mutableSetOf<Pair<Int?, String>>()
            var i = 0
            while (i < lines.size && problems.size < 5) {
                val index = i++
                val located = LOCATED.find(lines[index])
                val bare = if (located == null) BARE.find(lines[index]) else null
                if (located == null && bare == null) continue
                var message = (located?.groupValues?.get(3) ?: bare!!.groupValues[1]).trim()
                if (FATAL.containsMatchIn(message) && problems.isNotEmpty()) continue
                if (message == "Undefined control sequence.") {
                    val at = lines.subList(index + 1, minOf(lines.size, index + 12)).firstOrNull { Regex("""^l\.\d+ """).containsMatchIn(it) }
                    val command = at?.let { Regex("""(\\[A-Za-z@]+)\s*$""").find(it)?.groupValues?.get(1) }
                    if (command != null) message = "Undefined control sequence $command."
                }
                var line: Int? = null
                if (located != null) {
                    val name = located.groupValues[1].replace('\\', '/').substringAfterLast('/')
                    val number = located.groupValues[2].toIntOrNull()
                    if (name == PICTURE || name == DEFINITIONS) line = number
                    else if (name == PREAMBLE || name == DUMP) {
                        if (ownPreamble) line = number
                        else if (rootFile != null) message = "In the preamble of ${rootFile.fileName}: $message"
                    } else if (name != "$JOB.tex") message = "In $name, line $number: $message"
                }
                if (seen.add(line to message)) problems.add(TikzProblem(message, line))
            }
            return problems
        }

        /** A `.tex` file that compiles the picture on its own, with the styles and macros it takes from the paper. */
        private fun standalone(job: Job): String {
            val inlined = job.context.inlined
            val packages = LinkedHashSet<String>()
            for (match in Regex("""\\usepackage\s*(\[[^\]]*\])?\s*\{([^}]*)\}""").findAll(TikzTex.stripComments(inlined))) {
                for (name in match.groupValues[2].split(',').map { it.trim() }) {
                    if (STANDALONE_PACKAGES.matches(name) && name != "tikz") packages.add("\\usepackage${match.groupValues[1]}{$name}")
                }
            }
            val start = TikzTex.documentStart(inlined)
            val definitions = TikzTex.collectDefinitions(if (start < 0) inlined else inlined.substring(0, start)).map { it.text }
            val local = TikzTex.collectDefinitions(job.definitions).map { it.text }
            val picture = job.picture.split('\n')
            val first = maxOf(0, picture.indexOfFirst { it != "%" })
            var last = picture.size - 1
            while (last > first && picture[last] == "%") last--
            val all = definitions + local
            return (
                listOf("\\documentclass[border=2pt]{standalone}", "\\usepackage{tikz}") + packages +
                    (if (all.isEmpty()) emptyList() else listOf("\\makeatletter") + all + "\\makeatother") +
                    "\\begin{document}" + picture.subList(first, last + 1) + "\\end{document}" + ""
                ).joinToString("\n")
        }
    }
}
