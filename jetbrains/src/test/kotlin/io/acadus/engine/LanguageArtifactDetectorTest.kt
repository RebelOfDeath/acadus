package io.acadus.engine

import io.acadus.model.ArtifactKind
import junit.framework.TestCase

/**
 * The line-based detector for R, Julia, MATLAB/Octave and Stata. The cases come from the language
 * spec (`notes/oss/LANGUAGES.md`), written as a table: script text, then the paths expected, in order.
 */
class LanguageArtifactDetectorTest : TestCase() {

    private fun paths(language: ScriptLanguage, text: String): List<String> =
        LanguageArtifactDetector.detect(language, text.trimIndent()).map { it.path }

    private fun assertDetects(language: ScriptLanguage, text: String, vararg expected: String) =
        assertEquals(text, expected.toList(), paths(language, text))

    // --- R ---

    fun testRCalls() {
        val r = ScriptLanguage.R
        assertDetects(r, """ggsave("figs/p.png")""", "figs/p.png")
        assertDetects(r, """ggsave(filename = "figs/p.pdf", plot = p, width = 4)""", "figs/p.pdf")
        assertDetects(r, """ggsave(plot = p, filename = 'figs/p.svg')""", "figs/p.svg")
        assertDetects(r, """pdf("a.pdf")""", "a.pdf")
        assertDetects(r, """png("a.png", width = 800)""", "a.png")
        assertDetects(r, """svg("a.svg")""", "a.svg")
        assertDetects(r, """write.csv(df, "out/t.csv", row.names = FALSE)""", "out/t.csv")
        assertDetects(r, """write_csv(df, "out/t.csv")""", "out/t.csv")
        assertDetects(r, """readr::write_csv(df, "out/t.csv")""", "out/t.csv")
        assertDetects(r, """jsonlite::write_json(res, "out/r.json", auto_unbox = TRUE)""", "out/r.json")
        assertDetects(r, """write_json(res, "out/r.json")""", "out/r.json")
        assertDetects(r, """writeLines(txt, "out/n.txt")""", "out/n.txt")
        assertDetects(r, """writeLines("0.93", "out/n.txt")""", "out/n.txt")
    }

    fun testRIgnoresWhatIsNotAnOutputCall() {
        val r = ScriptLanguage.R
        assertDetects(r, """read.csv("data/in.csv")""")
        assertDetects(r, """my.write.csv(df, "out/t.csv")""")
        assertDetects(r, """ggsave(paste0("a", ".png"))""")
        assertDetects(r, """ggsave(out_path)""")
        assertDetects(r, """pdf(NULL)""")
        assertDetects(r, """png("a.bmp")""")
        assertDetects(r, """# ggsave("figs/p.png")""")
        assertDetects(r, """x <- 1 # write.csv(df, "out/t.csv")""")
    }

    fun testAHashInsideAStringIsNotAComment() {
        assertDetects(ScriptLanguage.R, """ggsave("fig#1.png")""", "fig#1.png")
    }

    fun testRKindsAndIds() {
        val found = LanguageArtifactDetector.detect(
            ScriptLanguage.R,
            "ggsave(\"figs/loss curve.png\")\nwrite_csv(df, \"out/Table-2.csv\")\nwriteLines(x, \"out/tex.tex\")\nggsave(\"x.eps\")"
        )
        assertEquals(listOf(ArtifactKind.FIGURE, ArtifactKind.VALUE, ArtifactKind.VALUE, ArtifactKind.FIGURE), found.map { it.kind })
        assertEquals(listOf("fig_loss_curve", "Table_2", "tex", "fig_x"), found.map { it.suggestedId })
        assertEquals(listOf(1, 2, 3, 4), found.map { it.line })
    }

    fun testTwoCallsOnOneLineComeInOrder() {
        assertDetects(ScriptLanguage.R, """png("a.png"); write_csv(df, "b.csv")""", "a.png", "b.csv")
    }

    // --- Julia ---

    fun testJuliaCalls() {
        val j = ScriptLanguage.JULIA
        assertDetects(j, """savefig("figs/p.png")""", "figs/p.png")
        assertDetects(j, """savefig(fig, "figs/p.pdf")""", "figs/p.pdf")
        assertDetects(j, """Plots.savefig(p, "figs/p.svg")""", "figs/p.svg")
        assertDetects(j, """save("figs/p.png", fig)""", "figs/p.png")
        assertDetects(j, """CSV.write("out/t.csv", df)""", "out/t.csv")
        assertDetects(j, """CSV.write("out/t.csv", df; delim = ',')""", "out/t.csv")
        assertDetects(j, """JSON.print(io, x)""")
        assertDetects(j, """JSON3.write("out/r.json", res)""", "out/r.json")
        assertDetects(j, """open("out/n.txt", "w") do io""", "out/n.txt")
        assertDetects(j, """open("data/in.txt", "r") do io""")
        assertDetects(j, """open("data/in.txt")""")
    }

    fun testJuliaComments() {
        assertDetects(ScriptLanguage.JULIA, """# savefig("figs/p.png")""")
        assertDetects(ScriptLanguage.JULIA, """savefig("figs/p.png") # the loss curve""", "figs/p.png")
        assertDetects(ScriptLanguage.JULIA, "A = B'; savefig(\"figs/p.png\")", "figs/p.png")
    }

    // --- MATLAB and Octave ---

    fun testMatlabCalls() {
        for (m in listOf(ScriptLanguage.MATLAB, ScriptLanguage.OCTAVE)) {
            assertDetects(m, "saveas(fig, 'figs/p.png')", "figs/p.png")
            assertDetects(m, "saveas(gcf, \"figs/p.pdf\");", "figs/p.pdf")
            assertDetects(m, "exportgraphics(fig, 'figs/p.png', 'Resolution', 300)", "figs/p.png")
            assertDetects(m, "print(fig, 'figs/p.png', '-dpng')", "figs/p.png")
            assertDetects(m, "print(fig, '-dpng', 'figs/p.png')", "figs/p.png")
            assertDetects(m, "print('figs/p.eps', '-depsc')", "figs/p.eps")
            assertDetects(m, "writetable(T, 'out/t.csv')", "out/t.csv")
            assertDetects(m, "writematrix(M, 'out/m.csv');", "out/m.csv")
            assertDetects(m, "fid = fopen('out/r.json', 'w');", "out/r.json")
            assertDetects(m, "fid = fopen('data/in.json', 'r');")
        }
    }

    fun testMatlabComments() {
        val m = ScriptLanguage.MATLAB
        assertDetects(m, "% saveas(fig, 'figs/p.png')")
        assertDetects(m, "saveas(fig, 'figs/p.png'); % the figure", "figs/p.png")
        assertDetects(m, "fprintf('%d\\n', 3); saveas(fig, 'figs/p.png')", "figs/p.png")
        assertDetects(m, "y = x'; saveas(fig, 'figs/p.png')", "figs/p.png")
    }

    // --- Stata ---

    fun testStataCommands() {
        val s = ScriptLanguage.STATA
        assertDetects(s, "graph export \"figs/p.png\", replace", "figs/p.png")
        assertDetects(s, "graph export figs/p.pdf, replace", "figs/p.pdf")
        assertDetects(s, "graph export figs/p.png", "figs/p.png")
        assertDetects(s, "export delimited using \"out/t.csv\", replace", "out/t.csv")
        assertDetects(s, "outsheet using \"out/t.csv\", comma replace", "out/t.csv")
        assertDetects(s, "esttab using \"out/t.tex\", replace", "out/t.tex")
        assertDetects(s, "esttab using out/t.tex, replace", "out/t.tex")
        assertDetects(s, "putexcel set \"out/t.csv\", replace", "out/t.csv")
    }

    fun testStataComments() {
        val s = ScriptLanguage.STATA
        assertDetects(s, "* graph export \"figs/p.png\", replace")
        assertDetects(s, "    * graph export \"figs/p.png\", replace")
        assertDetects(s, "// graph export \"figs/p.png\", replace")
        assertDetects(s, "graph export \"figs/p.png\", replace // the figure", "figs/p.png")
        assertDetects(s, "use \"data/in.csv\", clear")
    }

    // --- Shared ---

    fun testPathsAreReturnedAsWritten() {
        assertDetects(ScriptLanguage.R, """ggsave("/abs/p.png")""", "/abs/p.png")
        assertDetects(ScriptLanguage.R, """ggsave("../up/p.png")""", "../up/p.png")
        assertDetects(ScriptLanguage.R, """ggsave("figs/P.PNG")""", "figs/P.PNG")
    }

    fun testPythonHasItsOwnDetector() {
        assertEquals(emptyList<ArtifactCandidate>(), LanguageArtifactDetector.detect(ScriptLanguage.PYTHON, "plt.savefig('a.png')"))
    }

    fun testALineThatEndsInsideACallIsReadAsFarAsItGoes() {
        assertDetects(ScriptLanguage.R, "ggsave(\"figs/p.png\",\n  plot = p)", "figs/p.png")
        assertDetects(ScriptLanguage.R, "ggsave(\n  \"figs/p.png\")")
    }

    fun testLanguagesByExtension() {
        assertEquals(ScriptLanguage.R, ScriptLanguage.forPath("analysis/fit.R"))
        assertEquals(ScriptLanguage.R, ScriptLanguage.forPath("analysis/fit.r"))
        assertEquals(ScriptLanguage.JULIA, ScriptLanguage.forPath("fit.jl"))
        assertEquals(ScriptLanguage.STATA, ScriptLanguage.forPath("fit.do"))
        assertEquals(ScriptLanguage.PYTHON, ScriptLanguage.forPath("fit.py"))
        assertEquals(ScriptLanguage.MATLAB, ScriptLanguage.forPath("fit.m"))
        assertEquals(ScriptLanguage.OCTAVE, ScriptLanguage.forPath("fit.m", ScriptLanguage.M_OCTAVE))
        assertEquals(ScriptLanguage.MATLAB, ScriptLanguage.forPath("fit.m", "anything else"))
        assertNull(ScriptLanguage.forPath("fit.txt"))
        assertNull(ScriptLanguage.forPath("Makefile"))
    }

    fun testProducerIdsFromScriptPaths() {
        assertEquals("fit", ScriptLanguage.producerIdFor("analysis/fit.R"))
        assertEquals("fit", ScriptLanguage.producerIdFor("fit.do"))
        assertEquals("a.b", ScriptLanguage.producerIdFor("src/a.b.py"))
    }
}
