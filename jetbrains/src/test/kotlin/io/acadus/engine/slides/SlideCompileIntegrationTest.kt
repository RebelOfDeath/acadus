package io.acadus.engine.slides

import io.acadus.engine.latex.TexProblem
import io.acadus.engine.tikz.TestTikzWorkspace
import io.acadus.engine.tikz.TikzContextService
import junit.framework.TestCase
import org.apache.pdfbox.Loader
import org.apache.pdfbox.text.PDFTextStripper
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.CompletableFuture

/** Compiles decks with the machine's TeX, and passes where there is none. */
class SlideCompileIntegrationTest : TestCase() {

    private val deck = SlideDecks.DECK
    private val installed = SlideDecks.installed("pdflatex", "bibtex")
    private lateinit var workspace: TestTikzWorkspace
    private lateinit var service: SlideCompileService

    override fun setUp() {
        workspace = TestTikzWorkspace()
        SlideDecks.runPrograms(workspace)
        workspace.valuesText = "\\expandafter\\def\\csname acadus@test_acc\\endcsname{91.2\\%}\n"
        service = SlideCompileService(workspace, TikzContextService(workspace), workspace.cacheDir)
    }

    override fun tearDown() {
        service.dispose()
        workspace.delete()
    }

    private fun compile(source: String, scope: SlideScope = SlideScope.DECK): SlideCompile {
        val file = workspace.write("slides/talk.tex", source)
        return service.compile(file, source, SlideDecks.plain(source), scope)
    }

    private fun pages(result: SlideCompile): List<String> {
        val slides = when (result) {
            is SlideCompile.Done -> result.slides
            is SlideCompile.Failed -> result.partial ?: throw AssertionError(result.failure.toString())
        }
        return Loader.loadPDF(slides.pdf).use { document ->
            (1..document.numberOfPages).map { PDFTextStripper().apply { startPage = it; endPage = it }.getText(document) }
        }
    }

    fun testADeckHasItsOutlineItsPageCountsAndItsValues() {
        if (!installed) return
        val read = pages(compile(deck))
        assertEquals(5, read.size)
        assertTrue(read[1], "First part" in read[1] && "Second part" in read[1])
        assertTrue(read[2], Regex("""3\s*/\s*4""").containsMatchIn(read[2]))
        assertTrue(read[3], "91.2%" in read[3] && "??" in read[3])
        // A new number needs no new format.
        workspace.valuesText = workspace.valuesText!!.replace("91.2", "88.8")
        assertTrue("88.8%" in pages(compile(deck))[2])
        assertEquals(1, workspace.commands.count { "-ini" in it })
        assertEquals("nothing is written to the project", listOf("talk.tex"), Files.list(workspace.root.resolve("slides")).use { f -> f.map { it.fileName.toString() }.toList() })
    }

    fun testAnErrorIsAtItsLineAndTheOtherSlidesShow() {
        if (!installed) return
        val bad = compile(deck.replace("  \\tableofcontents", "  \\nothing here")) as SlideCompile.Failed
        assertEquals(TexProblem("Undefined control sequence \\nothing.", 9), bad.failure.problems.first())
        assertTrue(pages(bad).any { "Numbers" in it })
        val preamble = compile(deck.replace("\\usepackage{booktabs}", "\\nosuch")) as SlideCompile.Failed
        assertEquals(3, preamble.failure.problems.first().line)
    }

    fun testShellEscapeIsOffAndATallSlideIsNamed() {
        if (!installed) return
        val result = compile(deck.replace("  \\tableofcontents", "  \\immediate\\write18{touch pwned}\\rule{1cm}{12cm}"))
        val tall = (result as SlideCompile.Done).slides.overfull.single()
        assertEquals(10, tall.line)
        assertTrue(tall.cm > 3)
        assertFalse(Files.exists(workspace.root.resolve("slides/pwned")))
    }

    fun testANewerDeckStopsTheOlderWhileASlideGoesOn() {
        if (!installed) return
        workspace.write("slides/talk.tex", deck)
        val first = CompletableFuture.supplyAsync { compile(deck) }
        val slide = CompletableFuture.supplyAsync { compile(deck, SlideScope.SLIDE) }
        Thread.sleep(150)
        val second = compile(deck)
        assertEquals("cancelled", (first.get() as SlideCompile.Failed).failure.kind)
        assertTrue(slide.get() is SlideCompile.Done)
        assertTrue(second is SlideCompile.Done)
    }

    fun testTheBibliographyIsMade() {
        if (!installed) return
        workspace.write("slides/refs.bib", "@book{knuth, author={Donald Knuth}, title={The TeXbook}, year={1984}, publisher={AW}}")
        val source = deck.replace("  \\tableofcontents", "  \\cite{knuth}").replace(
            "\\end{document}",
            "\\begin{frame}{References}\\bibliographystyle{plain}\\bibliography{refs}\\end{frame}\n\\end{document}",
        )
        assertTrue(pages(compile(source)).any { "The TeXbook" in it })
    }
}
