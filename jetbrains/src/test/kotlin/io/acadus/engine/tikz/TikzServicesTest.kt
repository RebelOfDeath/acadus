package io.acadus.engine.tikz

import junit.framework.TestCase
import java.nio.file.Files
import java.nio.file.Path

class TikzServicesTest : TestCase() {

    private lateinit var workspace: TestTikzWorkspace
    private lateinit var contexts: TikzContextService
    private lateinit var graphics: TikzGraphicsService
    private lateinit var preview: TikzPreviewService

    override fun setUp() {
        super.setUp()
        workspace = TestTikzWorkspace()
        contexts = TikzContextService(workspace)
        graphics = TikzGraphicsService(workspace, contexts)
        preview = TikzPreviewService(workspace, contexts, graphics)
    }

    override fun tearDown() {
        workspace.delete()
        super.tearDown()
    }

    private val picture = "\\begin{tikzpicture}\n\\node {\\acadusvalue{acc}};\n\\end{tikzpicture}\n"

    private fun paper(): Path {
        workspace.write("paper/macros.tex", "\\newcommand{\\model}{M}\n")
        workspace.write("paper/local.sty", "\\usepackage{xcolor}\n\\definecolor{ours}{HTML}{112233}\n")
        workspace.write(
            "paper/main.tex",
            "\\documentclass{article}\n\\usepackage{neurips_2025}\n\\usepackage{local}\n\\input{macros}\n" +
                "\\begin{document}\n\\input{figures/model.tikz}\n\\end{document}\n",
        )
        return workspace.write("paper/figures/model.tikz", picture)
    }

    fun testContextInlinesDefinitionsOfTheRootPreamble() {
        val context = contexts.contextFor(paper())
        assertEquals(workspace.root.resolve("paper"), context.rootDir)
        assertTrue(context.context.contains("\\newcommand{\\model}{M}"))
        assertTrue(context.context.contains("\\definecolor{ours}"))
        assertTrue(context.context.contains("\\usepackage{xcolor}"))
        assertEquals("Text width", context.paperWidths.single().label)
        assertFalse(context.ownPreamble)
    }

    fun testDocumentWithItsOwnPreambleSendsNoContext() {
        val file = workspace.write("alone.tex", "\\documentclass{article}\n\\begin{document}\n$picture\\end{document}\n")
        val context = contexts.contextFor(file)
        assertTrue("only the values are added", context.context.startsWith("\\newcommand{\\acadusvalue}"))
        assertTrue(context.ownPreamble)
        assertEquals(file, context.rootFile)
    }

    fun testImportWritesInsideTheProjectAndNeverOverwrites() {
        val figure = paper()
        val png = TikzImageFormatsTest.png(10, 10)
        val first = graphics.importImage(figure, "../../My Plot.png", png) as TikzImport.Done
        assertEquals("figures/My-Plot", first.path.removeSuffix(".png"))
        assertEquals(workspace.root.resolve("paper/figures/My-Plot.png"), first.file)
        assertEquals(first.path, (graphics.importImage(figure, "My Plot.png", png) as TikzImport.Done).path)
        val other = graphics.importImage(figure, "My Plot.png", TikzImageFormatsTest.png(11, 11)) as TikzImport.Done
        assertEquals("figures/My-Plot-2.png", other.path)
        val loaded = graphics.load(figure, listOf(first.path, "nothing", "a\\b"))
        assertTrue(loaded[first.path] is TikzAsset.Resolved)
        assertEquals(TikzAsset.Missing, loaded["nothing"])
        assertTrue(loaded["a\\b"] is TikzAsset.Unsupported)
    }

    fun testImportRefusals() {
        val figure = paper()
        assertTrue(graphics.importImage(figure, "a.png", "hello".toByteArray()) is TikzImport.Refused)
        val external = "<svg xmlns=\"http://www.w3.org/2000/svg\"><image href=\"/etc/passwd\"/></svg>".toByteArray()
        assertTrue(graphics.importImage(figure, "a.svg", external) is TikzImport.Refused)
        // No program can turn an SVG into a PDF here, so the page draws it.
        assertEquals(TikzImport.NeedsRaster, graphics.importImage(figure, "a.svg", "<svg width=\"9\" height=\"9\"/>".toByteArray()))
    }

    fun testLinksOutOfTheProjectAreRefused() {
        val figure = paper()
        val outside = Files.createTempDirectory("tikz-outside-")
        try {
            Files.write(outside.resolve("secret.png"), TikzImageFormatsTest.png(4, 4))
            Files.createSymbolicLink(workspace.root.resolve("paper/link"), outside)
            assertFalse(workspace.inProject(workspace.root.resolve("paper/link/new.png")))
            assertFalse(workspace.inProject(workspace.root.resolve("../x")))
            assertTrue(graphics.load(figure, listOf("link/secret"))["link/secret"] is TikzAsset.Unsupported)
        } finally {
            TikzIo.deleteRecursively(outside)
        }
    }

    fun testSanitizedImageNames() {
        assertEquals("image-con", TikzGraphicsService.sanitizeImageName("con.png"))
        assertEquals("image", TikzGraphicsService.sanitizeImageName("../..png"))
        assertEquals("Uber-x", TikzGraphicsService.sanitizeImageName("C:\\a\\\u00dcber #x.PDF"))
    }

    private fun fakeTex(argv: List<String>, cwd: Path): TikzProcessResult {
        val out = argv.firstOrNull { it.startsWith("--output=") }?.removePrefix("--output=")
        val dir = argv.firstOrNull { it.startsWith("-output-directory=") }?.removePrefix("-output-directory=")
        when {
            "--version" in argv -> return TikzProcessResult(0, "TeX 3.14")
            "-ini" in argv -> Files.write(Path.of(dir!!, argv.first { it.startsWith("-jobname=") }.substringAfter('=') + ".fmt"), byteArrayOf(1))
            argv[0] == "latex" -> Files.write(Path.of(dir!!, "acadus-tikz-preview.dvi"), byteArrayOf(1))
            argv[0] == "pdflatex" -> Files.write(Path.of(dir!!, "acadus-tikz-preview.pdf"), "%PDF-".toByteArray())
            argv[0] == "dvisvgm" -> Files.writeString(Path.of(out!!), "<svg/>")
        }
        return TikzProcessResult(0)
    }

    fun testPreviewRunsTexWithoutShellEscapeAndKeepsTheFormat() {
        val figure = paper()
        workspace.values = mapOf("acc" to "91.2")
        var compiledPicture = ""
        workspace.program = { argv, cwd, _ ->
            argv.firstOrNull { it.startsWith("-output-directory=") }?.substringAfter('=')?.let { dir ->
                TikzIo.readBytes(Path.of(dir, "acadus-tikz-picture.tex"))?.let { compiledPicture = it.toString(Charsets.UTF_8) }
                assertTrue(Files.exists(Path.of(dir, "acadus.sty")))
            }
            fakeTex(argv, cwd)
        }
        val source = workspace.readText(figure)!!
        val result = preview.preview(figure, source, 0)
        assertEquals("<svg/>", (result as TikzCompile.Done).data.toString(Charsets.UTF_8))
        assertTrue(compiledPicture.contains("{91.2}"))
        val tex = workspace.commands.filter { (it[0] == "latex" || it[0] == "pdflatex") && "--version" !in it }
        assertTrue(tex.isNotEmpty())
        assertTrue(tex.all { "-no-shell-escape" in it })
        preview.preview(figure, source, 0)
        assertEquals("the dumped format is reused", 1, workspace.commands.count { "-ini" in it })
    }

    fun testPreviewWithoutTexSaysSo() {
        val figure = paper()
        val result = preview.preview(figure, workspace.readText(figure)!!, 0) as TikzCompile.Failed
        assertEquals("no-tex", result.kind)
        assertEquals("failed", (preview.preview(figure, "no picture", 0) as TikzCompile.Failed).kind)
    }

    fun testNewerPreviewCancelsTheOlder() {
        val figure = paper()
        val source = workspace.readText(figure)!!
        var newer: TikzCompile? = null
        var nested = false
        workspace.program = { argv, cwd, cancel ->
            if (argv[0] == "latex" && "-ini" !in argv && "--version" !in argv && !nested) {
                nested = true
                newer = preview.preview(figure, source, 0)
                TikzProcessResult(1, cancelled = cancel.isCancelled)
            } else {
                fakeTex(argv, cwd)
            }
        }
        val older = preview.preview(figure, source, 0)
        assertEquals("cancelled", (older as TikzCompile.Failed).kind)
        assertTrue(newer is TikzCompile.Done)
    }

    fun testStandaloneExportKeepsDefinitions() {
        val figure = paper()
        val result = preview.export(figure, workspace.readText(figure)!!, 0, "tex") as TikzCompile.Done
        val tex = result.data.toString(Charsets.UTF_8)
        assertTrue(tex.startsWith("\\documentclass[border=2pt]{standalone}\n\\usepackage{tikz}\n\\usepackage{xcolor}"))
        assertTrue(tex.contains("\\definecolor{ours}"))
        assertTrue(tex.contains("\\begin{tikzpicture}"))
        assertTrue(tex.endsWith("\\end{document}\n"))
    }

    fun testTexProblemsGiveDocumentLines() {
        val output = """
            ./acadus-tikz-picture.tex:7: Undefined control sequence.
            l.7 \nodes
            /tmp/x/acadus-tikz-preamble.tex:3: Missing number, treated as zero.
            ./acadus-tikz-picture.tex:7:  ==> Fatal error occurred, no output PDF file produced!
        """.trimIndent()
        val problems = TikzPreviewService.texProblems(output, ownPreamble = false, rootFile = Path.of("/p/main.tex"))
        assertEquals(TikzProblem("Undefined control sequence \\nodes.", 7), problems[0])
        assertEquals(TikzProblem("In the preamble of main.tex: Missing number, treated as zero."), problems[1])
        assertEquals(2, problems.size)
        assertEquals(3, TikzPreviewService.texProblems(output, ownPreamble = true, rootFile = null)[1].line)
    }

    fun testValuesReachTheCanvasContext() {
        val figure = paper()
        workspace.values = mapOf("acc" to "91.2")
        val context = contexts.contextFor(figure)
        assertTrue(context.context.contains("\\newcommand{\\acadusvalue}[1]{\\ifthenelse{\\equal{#1}{acc}}{91.2}{??}}"))
        assertFalse(context.inlined.contains("ifthenelse"))
        val alone = workspace.write("alone.tex", "\\documentclass{article}\n\\begin{document}\n$picture\\end{document}\n")
        assertTrue(contexts.contextFor(alone).context.startsWith("\\newcommand{\\acadusvalue}"))
    }

    fun testARefusedProgramIsSaidAsSuch() {
        val figure = paper()
        workspace.program = { _, _, _ -> TikzProcessResult(-1, startError = true, refusal = "Not trusted.") }
        val result = preview.preview(figure, workspace.readText(figure)!!, 0) as TikzCompile.Failed
        assertEquals("failed", result.kind)
        assertEquals("Not trusted.", result.problems.single().message)
    }

    fun testDroppedFiles() {
        val image = workspace.write("img/a.png", TikzImageFormatsTest.png(4, 4))
        assertEquals(TikzDropped.Image("a.png", image), TikzDropped.resolve(image.toUri().toString(), workspace.root))
        listOf(
            "https://example.com/a.png", "file:///etc/passwd", "file:///tmp/outside.png", "not a uri",
            workspace.root.toUri().toString() + "img/%2e%2e/%2e%2e/x.png", workspace.root.toUri().toString() + "missing.png",
        ).forEach { assertTrue(it, TikzDropped.resolve(it, workspace.root) is TikzDropped.Refused) }
    }
}
