package io.acadus.engine.tikz

import io.acadus.engine.latex.TexFailed
import io.acadus.engine.latex.TexFailure
import io.acadus.engine.latex.TexFormatRequest
import io.acadus.engine.latex.TexFormats
import io.acadus.engine.latex.TexProblem
import io.acadus.engine.latex.TexRun
import io.acadus.engine.latex.texGuarded
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.ConcurrentHashMap

typealias TikzProblem = TexProblem

sealed interface TikzCompile {
    class Done(val data: ByteArray, val durationMs: Long) : TikzCompile

    /** [kind] is `no-tex`, `cancelled` (a newer preview replaced this one) or `failed`. */
    data class Failed(val failure: TexFailure) : TikzCompile {
        val kind get() = failure.kind
        val problems get() = failure.problems
    }
}

/** Compiles one picture with TeX. Port of `core/src/tikz/TikzPreviewService.ts`, with the same safety rules. */
class TikzPreviewService(
    private val workspace: TikzWorkspace,
    private val contexts: TikzContextService,
    private val graphics: TikzGraphicsService,
    private val timeLimitMs: Long = TIME_LIMIT_MS,
) {
    private val running = ConcurrentHashMap<Path, TikzCancel>()
    private val formats = TexFormats(workspace, workspace.cacheDir)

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
        formats.dispose()
    }

    private fun guarded(work: () -> ByteArray): TikzCompile = texGuarded({ TikzCompile.Failed(it) }) {
        val started = System.currentTimeMillis()
        TikzCompile.Done(work(), System.currentTimeMillis() - started)
    }

    private fun prepare(file: Path, source: String, figureIndex: Int): Job {
        val context = contexts.contextFor(file, source)
        val pictures = TikzTex.findPictures(source)
        val picture = pictures.getOrNull(figureIndex) ?: throw TexFailed("The document has no TikZ picture.")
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
        val unicode = TexRun.unicodeProgram(
            workspace, "${context.preamble}\n$source", TikzTex.stripComments("${context.inlined}\n$source"),
        )
        return Job(context, preamble, definitionsText, pictureText, content, unicode, needsPdf)
    }

    private fun compile(file: Path, source: String, figureIndex: Int, format: String, cancel: TikzCancel): TikzCompile = guarded {
        val job = prepare(file, source, figureIndex)
        val dir = Files.createTempDirectory("acadus-tikz-")
        try {
            typesetPicture(TexRun(workspace, job.context.rootDir, dir, cancel, System.currentTimeMillis() + timeLimitMs), job, format)
        } finally {
            TikzIo.deleteRecursively(dir)
        }
    }

    private fun typesetPicture(run: TexRun, job: Job, format: String): ByteArray {
        val dir = run.dir
        // latex and dvisvgm are the faster way to SVG. pdfTeX reads PDF, PNG and JPG files by itself.
        if (format == "svg" && !job.needsPdf && job.unicode == null) {
            val dvi = typeset(run, job, "latex")
            if (dvi != null) {
                val out = dir.resolve("picture.svg")
                val converted = run.process(
                    listOf("dvisvgm", "--page=1", "--no-fonts", "--exact", "--bbox=min", "--output=$out", dvi.toString()),
                )
                if (converted.succeeded) TikzIo.readBytes(out)?.let { return it }
            }
        }
        val program = job.unicode ?: "pdflatex"
        val pdf = typeset(run, job, program)
            ?: throw TexFailed.noProgram(program, "the compiled picture")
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
            if (!run.process(argv).succeeded) continue
            TikzIo.readBytes(out)?.let { return it }
        }
        throw TexFailed("Turning the compiled picture into an image needs pdftocairo (part of poppler).", "no-tex")
    }

    /**
     * Runs TeX once and returns the DVI or PDF file, or null when the program is not installed. A TeX error
     * throws with the lines of the document.
     */
    private fun typeset(run: TexRun, job: Job, program: String): Path? {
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

        val format = if (program == "latex" || program == "pdflatex") formats.formatFor(
            run, TexFormatRequest(program, preamble, listOf(job.values) + job.context.dependencies.map { it.content }, DUMP),
        ) else null
        fun attempt(name: String?): TikzProcessResult {
            Files.writeString(dir.resolve("$JOB.tex"), body(name == null))
            Files.deleteIfExists(output)
            return run.process(
                listOf(program) + listOfNotNull(name?.let { "-fmt=$it" }) + listOf(
                    "-output-directory=$dir", "-jobname=$JOB", "-interaction=nonstopmode", "-halt-on-error",
                    "-file-line-error", "-no-shell-escape", "$JOB.tex",
                ),
            )
        }

        var result = attempt(format?.name)
        if (result.startError) return null
        var problems = problemsOf(job, result)
        // An error that is not the picture's may come from the dumped preamble: compile it in full instead.
        if (format != null && !result.succeeded && problems.none { it.line != null }) {
            result = attempt(null)
            if (result.succeeded) TikzIo.writeAtomic(format.failed, ByteArray(0))
            problems = problemsOf(job, result)
        }
        if (result.succeeded && Files.exists(output)) return output
        val log = TikzIo.readBytes(dir.resolve("$JOB.log"))?.toString(Charsets.UTF_8) ?: result.stdout
        throw TexFailed(
            TexFailure(
                "failed",
                problems.ifEmpty { listOf(TikzProblem("TeX produced no page for this picture.")) },
                log.takeLast(LOG_TAIL),
            ),
        )
    }

    private fun problemsOf(job: Job, result: TikzProcessResult): List<TikzProblem> =
        // The terminal output is not wrapped as often as the log is.
        if (result.succeeded) emptyList() else texProblems(result.stdout, job.context.ownPreamble, job.context.rootFile)

    companion object {
        private const val PICTURE = "acadus-tikz-picture.tex"
        private const val DEFINITIONS = "acadus-tikz-definitions.tex"
        private const val PREAMBLE = "acadus-tikz-preamble.tex"
        private const val DUMP = "acadus-tikz-dump.tex"
        private const val JOB = "acadus-tikz-preview"
        private const val TIME_LIMIT_MS = 60_000L
        private const val LOG_TAIL = 6000
        private val STANDALONE_CLASS = Regex("""(\\documentclass\s*(?:\[[^\]]*\])?\s*)\{standalone\}""")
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

        /** The errors of a TeX run made with `-file-line-error`, with the document's line numbers. */
        fun texProblems(output: String, ownPreamble: Boolean, rootFile: Path?): List<TikzProblem> =
            TexRun.texErrors(output) { name, line, message, _ ->
                when (name) {
                    PICTURE, DEFINITIONS -> TikzProblem(message, line)
                    PREAMBLE, DUMP -> when {
                        ownPreamble -> TikzProblem(message, line)
                        rootFile != null -> TikzProblem("In the preamble of ${rootFile.fileName}: $message")
                        else -> TikzProblem(message)
                    }
                    "$JOB.tex" -> TikzProblem(message)
                    else -> TikzProblem("In $name, line $line: $message")
                }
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
