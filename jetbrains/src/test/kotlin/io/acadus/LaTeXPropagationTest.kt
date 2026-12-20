package io.acadus

import com.intellij.openapi.application.WriteAction
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.EmptyProgressIndicator
import com.intellij.openapi.project.guessProjectDir
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.intellij.testFramework.replaceService
import io.acadus.adapters.ExecutionService
import io.acadus.adapters.VcsProvenanceService
import io.acadus.engine.FingerprintService
import io.acadus.engine.PropagationService
import io.acadus.engine.ProvenanceGraphService
import io.acadus.engine.latex.LaTeXValuePropagator
import io.acadus.model.ExecutionResult
import io.acadus.model.Fingerprint
import io.acadus.settings.AcadusSettings
import io.acadus.settings.AiBackend

class LaTeXPropagationTest : BasePlatformTestCase() {

    private var runCounter = 0
    private var previousBackend: AiBackend = AiBackend.CLAUDE_CLI

    override fun setUp() {
        super.setUp()
        runCounter = 0
        project.basePath?.let { java.io.File(it, ".acadus/graph.json").delete() }
        // This test exercises propagation/regeneration, not AI rewrite backend selection -- pin
        // NONE so it doesn't shell out to a real `claude` CLI on machines that have one on PATH.
        val state = AcadusSettings.getInstance().state
        previousBackend = state.aiBackend
        state.aiBackend = AiBackend.NONE
    }

    override fun tearDown() {
        try {
            AcadusSettings.getInstance().state.aiBackend = previousBackend
        } finally {
            super.tearDown()
        }
    }

    private fun setupLaTeXProject() {
        myFixture.addFileToProject(".acadus/manifest.yaml", """
            version: 1
            producers:
              - id: train
                script: scripts/train.py
                inputs: [data/raw.csv, scripts/train.py]
                artifacts:
                  - id: fig_loss
                    kind: figure
                    path: figures/loss.pdf
                  - id: acc
                    kind: value
                    path: results/metrics.json
                    selector: $.accuracy
                    format: ".2%"
        """.trimIndent())
        myFixture.addFileToProject("scripts/train.py", "LR = 0.05")
        myFixture.addFileToProject("data/raw.csv", "x,y\n1,2")
        myFixture.addFileToProject("figures/loss.pdf", "fake-pdf-v1")
        myFixture.addFileToProject("results/metrics.json", """{"accuracy": 0.924}""")
        myFixture.addFileToProject("paper/main.tex", """
            \documentclass{article}
            \usepackage{acadus}
            \begin{document}
            \begin{figure}
            % acadus:figure id=fig_loss
            \includegraphics{figures/loss.pdf}
            \caption{Training loss}
            \end{figure}

            The accuracy is \acadusvalue{acc} on the held-out set.
            \end{document}
        """.trimIndent())
    }

    private fun installFakes() {
        val fakeExec = object : ExecutionService(project) {
            override fun runScript(producer: io.acadus.model.Producer, indicator: com.intellij.openapi.progress.ProgressIndicator): ExecutionResult {
                runCounter++
                val baseDir = project.guessProjectDir()!!
                val accuracy = if (runCounter == 1) "0.924" else "0.9385"
                val imgData = if (runCounter == 1) "fake-pdf-v1" else "fake-pdf-v2"
                WriteAction.runAndWait<Exception> {
                    baseDir.findFileByRelativePath("figures/loss.pdf")!!
                        .setBinaryContent(imgData.toByteArray())
                    baseDir.findFileByRelativePath("results/metrics.json")!!
                        .setBinaryContent("""{"accuracy": $accuracy}""".toByteArray())
                }
                return ExecutionResult(0, "done", "", 100)
            }
        }
        val fakeVcs = object : VcsProvenanceService(project) {
            override fun currentCommit(): String? = "abc1234"
            override fun isDirty(): Boolean = false
        }
        project.replaceService(ExecutionService::class.java, fakeExec, testRootDisposable)
        project.replaceService(VcsProvenanceService::class.java, fakeVcs, testRootDisposable)
    }

    fun testGeneratedValuesFileWritten() {
        setupLaTeXProject()
        installFakes()

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        val propagation = project.service<PropagationService>()
        propagation.regenerateProducer("train", EmptyProgressIndicator())

        val valuesFile = myFixture.findFileInTempDir("acadus-values.tex")
        assertNotNull("acadus-values.tex should be created", valuesFile)

        val content = String(valuesFile!!.contentsToByteArray())
        assertTrue("Should contain acadus@acc definition",
            content.contains("acadus@acc"))
        assertTrue("Should contain the formatted value",
            content.contains("92.40"))
    }

    fun testGeneratedValuesFileUpdatedOnRegeneration() {
        setupLaTeXProject()
        installFakes()

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        val propagation = project.service<PropagationService>()

        // First run: accuracy = 0.924 -> 92.40%
        propagation.regenerateProducer("train", EmptyProgressIndicator())

        var valuesFile = myFixture.findFileInTempDir("acadus-values.tex")!!
        var content = String(valuesFile.contentsToByteArray())
        assertTrue("First run should have 92.40", content.contains("92.40"))

        // Change script to trigger staleness
        WriteAction.runAndWait<Exception> {
            project.guessProjectDir()!!
                .findFileByRelativePath("scripts/train.py")!!
                .setBinaryContent("LR = 0.08".toByteArray())
        }

        // Second run: accuracy = 0.9385 -> 93.85%
        propagation.regenerateProducer("train", EmptyProgressIndicator())

        valuesFile = myFixture.findFileInTempDir("acadus-values.tex")!!
        content = String(valuesFile.contentsToByteArray())
        assertTrue("Second run should have 93.85", content.contains("93.85"))
        assertFalse("Should not still have 92.40", content.contains("92.40"))
    }

    fun testLaTeXManuscriptNotModified() {
        setupLaTeXProject()
        installFakes()

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        val mainTexBefore = String(myFixture.findFileInTempDir("paper/main.tex")!!.contentsToByteArray())

        val propagation = project.service<PropagationService>()
        propagation.regenerateProducer("train", EmptyProgressIndicator())

        val mainTexAfter = String(myFixture.findFileInTempDir("paper/main.tex")!!.contentsToByteArray())
        assertEquals("LaTeX manuscript should NOT be modified by propagation",
            mainTexBefore, mainTexAfter)
    }

    fun testLaTeXEscaping() {
        assertEquals("93.85\\%", LaTeXValuePropagator.escapeForLaTeX("93.85%"))
        assertEquals("0.924", LaTeXValuePropagator.escapeForLaTeX("0.924"))
        assertEquals("10\\#", LaTeXValuePropagator.escapeForLaTeX("10#"))
        assertEquals("a \\& b", LaTeXValuePropagator.escapeForLaTeX("a & b"))
    }

    fun testBackslashIsWrittenAsTextbackslashWithASpace() {
        assertEquals("a\\textbackslash b", LaTeXValuePropagator.escapeForLaTeX("a\\b"))
        assertEquals("a\\textbackslash  b", LaTeXValuePropagator.escapeForLaTeX("a\\ b"))
        assertEquals("end\\textbackslash ", LaTeXValuePropagator.escapeForLaTeX("end\\"))
        assertEquals("\\textbackslash \\textbackslash ", LaTeXValuePropagator.escapeForLaTeX("\\\\"))
    }

    fun testEscapingRoundTripsAndReadsTheOldBackslashForm() {
        val raw = "\\%$#&_{}~^ \\textbackslash{} \\{ 100% of {x_1}^2 ~ $ # &"
        assertEquals(raw, LaTeXValuePropagator.unescapeFromLaTeX(LaTeXValuePropagator.escapeForLaTeX(raw)))
        assertEquals("a\\b", LaTeXValuePropagator.unescapeFromLaTeX("a\\textbackslash{}b"))
        // What earlier versions wrote for a backslash.
        assertEquals("a\\b", LaTeXValuePropagator.unescapeFromLaTeX("a\\textbackslash\\{\\}b"))
    }

    fun testValueGroundingWithGeneratedFile() {
        setupLaTeXProject()
        myFixture.addFileToProject("acadus-values.tex",
            "\\expandafter\\def\\csname acadus@acc\\endcsname{92.40\\%}\n")
        installFakes()

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        // The binding parser reads the generated values file, unescapes LaTeX,
        // and populates renderedText with the display form.
        val bindings = graphService.bindingsForArtifact("acc")
        val texBindings = bindings.filter { it.manuscriptPath.endsWith(".tex") }
        assertTrue("Should have LaTeX bindings", texBindings.isNotEmpty())
        assertEquals("92.40%", texBindings[0].renderedText)
    }
}
