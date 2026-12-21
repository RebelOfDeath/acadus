package io.acadus.engine

import io.acadus.model.ArtifactKind
import junit.framework.TestCase
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File

/**
 * The line-based detector for R, Julia, MATLAB/Octave and Stata. `testData/language-detection/cases.json`
 * is the case file shared with the VS Code core (`vscode/packages/core/test/fixtures/language-detection/`):
 * each case has a language, a script and the paths and kinds expected, in order. Both implementations run
 * all of them.
 */
class LanguageArtifactDetectorTest : TestCase() {

    private fun languageOf(name: String) = when (name) {
        "r" -> ScriptLanguage.R
        "julia" -> ScriptLanguage.JULIA
        "matlab" -> ScriptLanguage.MATLAB
        "octave" -> ScriptLanguage.OCTAVE
        "stata" -> ScriptLanguage.STATA
        else -> error("unknown language in the case file: $name")
    }

    fun testTheSharedCases() {
        val file = File("src/test/testData/language-detection/cases.json")
        val cases = Json.parseToJsonElement(file.readText()).jsonArray
        assertTrue("the case file has cases", cases.size >= 60)
        for (case in cases) {
            val c = case.jsonObject
            val name = c["name"]!!.jsonPrimitive.content
            val expected = c["expected"]!!.jsonArray.map { it.jsonObject["path"]!!.jsonPrimitive.content to it.jsonObject["kind"]!!.jsonPrimitive.content }
            val language = languageOf(c["language"]!!.jsonPrimitive.content)
            val found = LanguageArtifactDetector.detect(language, c["source"]!!.jsonPrimitive.content)
            assertEquals(name, expected, found.map { it.path to if (it.kind == ArtifactKind.FIGURE) "figure" else "value" })
            // Octave reads like MATLAB.
            if (language == ScriptLanguage.MATLAB) {
                assertEquals("$name (octave)", found, LanguageArtifactDetector.detect(ScriptLanguage.OCTAVE, c["source"]!!.jsonPrimitive.content))
            }
        }
    }

    fun testIdsAndLines() {
        val found = LanguageArtifactDetector.detect(
            ScriptLanguage.R,
            "x <- 1\nggsave(\"figs/loss_curve.png\")\n\nwrite_csv(df, \"out/Table2.csv\")\nwriteLines(x, \"out/tex.tex\")\nggsave(\"x.eps\")"
        )
        assertEquals(listOf(ArtifactKind.FIGURE, ArtifactKind.VALUE, ArtifactKind.VALUE, ArtifactKind.FIGURE), found.map { it.kind })
        assertEquals(listOf("fig_loss_curve", "Table2", "tex", "fig_x"), found.map { it.suggestedId })
        assertEquals(listOf(2, 4, 5, 6), found.map { it.line })
    }

    fun testPythonHasItsOwnDetector() {
        assertEquals(emptyList<ArtifactCandidate>(), LanguageArtifactDetector.detect(ScriptLanguage.PYTHON, "plt.savefig('a.png')"))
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
