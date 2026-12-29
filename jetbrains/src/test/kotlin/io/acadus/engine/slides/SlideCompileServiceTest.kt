package io.acadus.engine.slides

import io.acadus.engine.latex.TexProblem
import io.acadus.engine.tikz.TestTikzWorkspace
import io.acadus.engine.tikz.TikzCancel
import io.acadus.engine.tikz.TikzContextService
import io.acadus.engine.tikz.TikzIo
import io.acadus.engine.tikz.TikzProcessResult
import junit.framework.TestCase
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CyclicBarrier
import java.util.concurrent.Executor
import java.util.concurrent.TimeUnit

/** The rules of [SlideCompileService], with a fake in place of TeX. */
class SlideCompileServiceTest : TestCase() {

    private lateinit var workspace: TestTikzWorkspace
    private lateinit var service: SlideCompileService
    private lateinit var file: Path

    /** The `.nav` text each run of TeX writes. The last one stays. */
    private var navs = mutableListOf("same")
    private var failing: (body: String, withFormat: Boolean) -> String? = { _, _ -> null }

    override fun setUp() {
        workspace = TestTikzWorkspace()
        service = service()
        file = workspace.write("talk.tex", SlideDecks.DECK)
        workspace.program = ::fakeTex
    }

    override fun tearDown() = workspace.delete()

    private fun service() =
        SlideCompileService(workspace, TikzContextService(workspace), workspace.cacheDir, background = Executor { it.run() })

    private fun fakeTex(argv: List<String>, @Suppress("UNUSED_PARAMETER") cwd: Path, @Suppress("UNUSED_PARAMETER") cancel: TikzCancel): TikzProcessResult {
        if ("--version" in argv) return TikzProcessResult(0, "TeX 3.14")
        val dir = Path.of(argv.first { it.startsWith("-output-directory=") }.substringAfter('='))
        if ("-ini" in argv) {
            Files.write(dir.resolve(argv.first { it.startsWith("-jobname=") }.substringAfter('=') + ".fmt"), byteArrayOf(1))
            return TikzProcessResult(0)
        }
        failing(Files.readString(dir.resolve("acadus-slides-body.tex")), argv.any { it.startsWith("-fmt=") })?.let { return TikzProcessResult(1, it) }
        Files.writeString(dir.resolve("acadus-slides.pdf"), "%PDF-")
        Files.writeString(dir.resolve("acadus-slides.marks"), "marks")
        Files.writeString(dir.resolve("acadus-slides.nav"), if (navs.size > 1) navs.removeFirst() else navs[0])
        return TikzProcessResult(0, "Overfull \\vbox (56.9pt too high) detected at line 10\n")
    }

    private fun compile(scope: SlideScope = SlideScope.DECK, source: String = SlideDecks.DECK, lane: String = "") =
        service.compile(file, source, SlideDecks.plain(source), scope, lane)

    private fun runs() = workspace.commands.filter { it[0] == "pdflatex" && "--version" !in it && "-ini" !in it }

    fun testADeckIsCompiledUntilItsAuxiliaryFilesSettle() {
        navs = mutableListOf("one", "two", "two")
        val done = compile() as SlideCompile.Done
        assertEquals(3, runs().size)
        assertEquals("%PDF-", done.slides.pdf.toString(Charsets.UTF_8))
        assertEquals("marks", done.slides.marks)
        assertEquals(listOf(OverfullBox(10, 2.0)), done.slides.overfull)
        assertTrue(workspace.commands.filter { "--version" !in it }.all { "-no-shell-escape" in it })
        assertTrue(runs().all { argv -> argv.any { it.startsWith("-fmt=") } })
        compile()
        assertEquals("a deck that did not change runs once", 4, runs().size)
        compile(SlideScope.SLIDE)
        assertEquals("a slide always runs once", 5, runs().size)
        assertEquals("one format", 1, workspace.commands.count { "-ini" in it })
    }

    fun testASlideStartsWithTheFilesOfTheLastDeckAlsoAfterARestart() {
        navs = mutableListOf("deck")
        compile()
        service = service()
        var seed: String? = null
        workspace.program = { argv, cwd, cancel ->
            val dir = argv.firstOrNull { it.startsWith("-output-directory=") }?.substringAfter('=')
            if (dir != null) seed = TikzIo.readBytes(Path.of(dir, "acadus-slides.nav"))?.toString(Charsets.UTF_8)
            fakeTex(argv, cwd, cancel)
        }
        compile(SlideScope.SLIDE)
        assertEquals("deck", seed)
    }

    fun testAPreambleThatCannotBeDumpedIsCompiledInFullFromThenOn() {
        failing = { _, withFormat -> if (withFormat) "! Something of the format." else null }
        assertTrue(compile() is SlideCompile.Done)
        val before = runs().size
        assertTrue(compile() is SlideCompile.Done)
        assertTrue(runs().drop(before).none { argv -> argv.any { it.startsWith("-fmt=") } })
    }

    fun testANewerCompileOfTheScopeCancelsTheOlderAndNoOtherScope() {
        var newer: SlideCompile? = null
        var other: SlideCompile? = null
        var nested = false
        workspace.program = { argv, cwd, cancel ->
            if (!nested && argv.any { it.startsWith("-fmt=") }) {
                nested = true
                other = compile(SlideScope.LAYER)
                assertFalse(cancel.isCancelled)
                newer = compile()
                TikzProcessResult(1, cancelled = cancel.isCancelled)
            } else {
                fakeTex(argv, cwd, cancel)
            }
        }
        assertEquals("cancelled", (compile() as SlideCompile.Failed).failure.kind)
        assertTrue(newer is SlideCompile.Done)
        assertTrue(other is SlideCompile.Done)
    }

    fun testLayersOfDifferentLanesCompileAtTheSameTime() {
        val both = CyclicBarrier(2)
        workspace.program = { argv, cwd, cancel ->
            if (argv.any { it.startsWith("-output-directory=") } && "-ini" !in argv) {
                both.await(10, TimeUnit.SECONDS)
                assertFalse(cancel.isCancelled)
            }
            fakeTex(argv, cwd, cancel)
        }
        val layers = listOf("theme", "elements").map { lane -> CompletableFuture.supplyAsync { compile(SlideScope.LAYER, lane = lane) } }
        layers.forEach { assertTrue(it.get(20, TimeUnit.SECONDS) is SlideCompile.Done) }
    }

    fun testWithoutTexTheReasonIsSaid() {
        workspace.program = { _, _, _ -> TikzProcessResult(-1, startError = true) }
        assertEquals("no-tex", (compile() as SlideCompile.Failed).failure.kind)
        workspace.program = { _, _, _ -> TikzProcessResult(-1, startError = true, refusal = "Not trusted.") }
        val refused = (compile() as SlideCompile.Failed).failure
        assertEquals("failed", refused.kind)
        assertEquals("Not trusted.", refused.problems.single().message)
    }

    fun testProblemsAreGivenAtTheirLines() {
        fun problems(output: String, own: Boolean = true) =
            SlideCompileService.slideProblems(output, own, Path.of("/p/main.tex"), SlideDecks.DECK)
        val body = "/t/acadus-slides-body.tex:10: Undefined control sequence.\n<argument>   \\tableofcontents\n"
        assertEquals(listOf(TexProblem("Undefined control sequence \\tableofcontents.", 9)) to true, problems(body))
        val preamble = "./acadus-slides-preamble.tex:3: Missing number."
        assertEquals(listOf(TexProblem("Missing number.", 3)) to false, problems(preamble))
        assertEquals(listOf(TexProblem("In the preamble of main.tex: Missing number.")) to false, problems(preamble, own = false))
        assertEquals("In line 2 of a fragile slide: Oops.", problems("./acadus-slides.vrb:2: Oops.").first.single().message)
        assertEquals("In own.sty, line 4: Oops.", problems("./own.sty:4: Oops.").first.single().message)
        assertEquals(TexProblem("Extra }.", 21), problems("./acadus-slides-body.tex:21: Extra }.").first.single())
    }
}
