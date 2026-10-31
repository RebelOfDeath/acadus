package com.jetbrains.acadus.inspection

import com.intellij.codeInsight.intention.IntentionAction
import com.jetbrains.acadus.adapters.exp.ExperimentFixtures
import com.jetbrains.acadus.adapters.exp.ExperimentProjectTestCase
import com.jetbrains.acadus.engine.ExperimentOrigin
import com.jetbrains.acadus.engine.ExperimentSupersession
import com.jetbrains.acadus.engine.PromotionRequest

/** The warning on a value whose experiment result has been superseded, and its fix. */
class LaTeXSupersededResultInspectionTest : ExperimentProjectTestCase() {

    private val first = """{"depth": 2, "lr": 0.1}"""
    private lateinit var artifactId: String

    private fun promoted(): String {
        write(".acadus/experiments/sweep.yaml", "id: sweep\nproducer: train\n")
        write(".acadus/experiments/sweep/aggregate.json", ExperimentFixtures.aggregateFile(listOf("train-a0", "train-a1"), 0.615))
        runRecord("train-a0", first, 0, "2026-10-31T12:01:00.000Z")
        runRecord("train-a1", first, 1, "2026-10-31T12:02:00.000Z")
        fake.experiment("sweep", """{"producer": "train", "statuses": [], "aggregate_file": ${ExperimentFixtures.aggregateFile(listOf("train-a0", "train-a1"), 0.615)},
            "aggregate_file_after": ${ExperimentFixtures.aggregateFile(listOf("train-a0", "train-a1", "train-a2"), 0.64)}}""")
        mirror()
        myFixture.configureByText("paper.tex", "\\documentclass{article}\n\\begin{document}\nAccuracy <caret>.\n\\end{document}\n")
        return promotion().promote(PromotionRequest("sweep", "acc", configId = "depth_2_lr_0_1"), myFixture.editor).artifactId
    }

    private fun warnings() = myFixture.doHighlighting().filter { it.description?.contains("newer finished run") == true }

    fun testAValueFromAnUpToDateAggregateHasNoWarning() {
        artifactId = promoted()
        myFixture.enableInspections(LaTeXSupersededResultInspection::class.java)

        assertEquals(emptyList<String>(), warnings().map { it.description })
    }

    fun testANewerFinishedRunGivesAWarningOnTheMacroWithAFixThatUpdatesIt() {
        artifactId = promoted()
        runRecord("train-a2", first, 2, "2026-10-31T13:00:00.000Z")
        myFixture.enableInspections(LaTeXSupersededResultInspection::class.java)

        val found = warnings()

        assertEquals(1, found.size)
        assertTrue(found.single().description, "experiment 'sweep'" in found.single().description!! && "1 newer finished run" in found.single().description!!)
        assertEquals("\\acadusvalue{$artifactId}", myFixture.editor.document.text.substring(found.single().startOffset, found.single().endOffset))
        val fix: IntentionAction = myFixture.getAllQuickFixes().single { it.text == "Update to the latest result" }
        assertNotNull(fix)
    }

    fun testTheFixAggregatesAgainAndTheWarningGoes() {
        artifactId = promoted()
        runRecord("train-a2", first, 2, "2026-10-31T13:00:00.000Z")
        // The fake's first aggregate writes the old file (what is on disk already); the fix is the second call.
        project.getService(com.jetbrains.acadus.adapters.exp.ExperimentService::class.java).aggregate("sweep")

        val message = promotion().updateToLatest(artifactId)

        assertTrue(message, "Aggregated" in message)
        myFixture.enableInspections(LaTeXSupersededResultInspection::class.java)
        assertEquals(emptyList<String>(), warnings().map { it.description })
        assertNull(ExperimentSupersession.check(baseDir, ExperimentOrigin.of(graph.artifactDecl(artifactId)!!, baseDir)!!))
    }

    fun testAValueThatDoesNotComeFromAnExperimentIsLeftAlone() {
        write(".acadus/manifest.yaml", "version: 1\nproducers:\n  - id: train\n    script: scripts/train.py\n    artifacts:\n      - {id: acc, kind: value, path: out/m.json, selector: \"\$.acc\"}\n")
        write("out/m.json", """{"acc": 0.9}""")
        mirror()
        myFixture.configureByText("paper.tex", "Accuracy \\acadusvalue{acc}.\n")
        myFixture.enableInspections(LaTeXSupersededResultInspection::class.java)

        assertEquals(emptyList<String>(), warnings().map { it.description })
    }
}
