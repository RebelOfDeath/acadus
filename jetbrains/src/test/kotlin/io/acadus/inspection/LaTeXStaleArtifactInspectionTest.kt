package io.acadus.inspection

import io.acadus.adapters.exp.ExperimentProjectTestCase

/**
 * `\acadusvalue{id}` is several tokens in TeXiFy's PSI (the command name, the group, the text), so the
 * inspection has to read the whole command element. These tests run on TeXiFy's real PSI of a `.tex` file.
 */
class LaTeXStaleArtifactInspectionTest : ExperimentProjectTestCase() {

    private fun warnings() = myFixture.doHighlighting().mapNotNull { it.description }

    private fun manifestWithNeverProducedValue() {
        write(".acadus/manifest.yaml", "version: 1\nproducers:\n  - id: train\n    script: scripts/train.py\n    artifacts:\n      - {id: acc, kind: value, path: out/m.json, selector: \"\$.acc\"}\n")
        mirror()
    }

    fun testAnUnknownValueIdIsReportedOnTheWholeMacro() {
        myFixture.configureByText("paper.tex", "\\documentclass{article}\n\\begin{document}\nAccuracy \\acadusvalue{nope}.\n\\end{document}\n")
        myFixture.enableInspections(LaTeXStaleArtifactInspection::class.java)

        val found = myFixture.doHighlighting().filter { it.description == "Unknown artifact id: nope" }

        assertEquals(warnings().toString(), 1, found.size)
        assertEquals("\\acadusvalue{nope}", myFixture.editor.document.text.substring(found.single().startOffset, found.single().endOffset))
    }

    fun testAValueThatWasNeverProducedIsReportedAsOutOfDate() {
        manifestWithNeverProducedValue()
        myFixture.configureByText("paper.tex", "\\documentclass{article}\n\\begin{document}\nAccuracy \\acadusvalue{acc}.\n\\end{document}\n")
        myFixture.enableInspections(LaTeXStaleArtifactInspection::class.java)

        // It says which value, why, and from which producer; it used to be "Artifact is out of date with its producing code".
        val found = warnings().filter {
            it == "acc is out of date: never produced. Its producer is train; regenerate it from the Acadus tool window or the Tools > Acadus menu."
        }

        assertEquals(warnings().toString(), 1, found.size)
    }

    fun testAFigureCommentWithAnUnknownIdIsStillReported() {
        myFixture.configureByText("paper.tex", "\\documentclass{article}\n\\begin{document}\n% acadus:figure id=missing_fig\n\\includegraphics{x.png}\n\\end{document}\n")
        myFixture.enableInspections(LaTeXStaleArtifactInspection::class.java)

        assertEquals(warnings().toString(), 1, warnings().count { it == "Unknown artifact id: missing_fig" })
    }

    fun testTextThatMerelyMentionsTheMacroIsLeftAlone() {
        myFixture.configureByText("paper.tex", "\\documentclass{article}\n\\begin{document}\nUse \\texttt{\\textbackslash acadusvalue} to bind values.\n\\end{document}\n")
        myFixture.enableInspections(LaTeXStaleArtifactInspection::class.java)

        assertEquals(warnings().toString(), 0, warnings().count { it.startsWith("Unknown artifact id") })
    }
}
