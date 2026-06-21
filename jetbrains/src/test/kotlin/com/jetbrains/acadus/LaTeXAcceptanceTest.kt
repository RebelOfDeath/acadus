package com.jetbrains.acadus

import com.intellij.openapi.application.WriteAction
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.EmptyProgressIndicator
import com.intellij.openapi.project.guessProjectDir
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.intellij.testFramework.replaceService
import com.jetbrains.acadus.adapters.ExecutionService
import com.jetbrains.acadus.adapters.VcsProvenanceService
import com.jetbrains.acadus.engine.*
import com.jetbrains.acadus.engine.latex.LaTeXValuePropagator
import com.jetbrains.acadus.model.*

class LaTeXAcceptanceTest : BasePlatformTestCase() {

    private var runCounter = 0

    override fun setUp() {
        super.setUp()
        runCounter = 0
        project.basePath?.let { java.io.File(it, ".acadus/graph.json").delete() }
    }

    private fun setupProject() {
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
        myFixture.addFileToProject("scripts/train.py", "SEED = 0\nEPOCHS = 20\nLR = 0.05\n")
        myFixture.addFileToProject("data/raw.csv", "x,y\n1,2\n2,4")
        myFixture.addFileToProject("figures/loss.pdf", "fake-pdf-initial")
        myFixture.addFileToProject("results/metrics.json", """{"accuracy": 0.924}""")
        myFixture.addFileToProject("paper/main.tex", """
            \documentclass{article}
            \usepackage{graphicx}
            \usepackage{acadus}
            \begin{document}
            \begin{figure}
            % acadus:figure id=fig_loss
            \includegraphics{figures/loss.pdf}
            \caption{Training loss}
            \end{figure}

            The model reached an accuracy of \acadusvalue{acc} on the held-out set.
            \end{document}
        """.trimIndent())
    }

    private fun installFakes() {
        val fakeExec = object : ExecutionService(project) {
            override fun runScript(script: String, indicator: com.intellij.openapi.progress.ProgressIndicator): ExecutionResult {
                runCounter++
                val baseDir = project.guessProjectDir()!!
                val accuracy = if (runCounter == 1) "0.924" else "0.9385"
                val pdfData = if (runCounter == 1) "fake-pdf-lr005" else "fake-pdf-lr008"
                WriteAction.runAndWait<Exception> {
                    baseDir.findFileByRelativePath("figures/loss.pdf")!!
                        .setBinaryContent(pdfData.toByteArray())
                    baseDir.findFileByRelativePath("results/metrics.json")!!
                        .setBinaryContent("""{"accuracy": $accuracy}""".toByteArray())
                }
                return ExecutionResult(0, "Training complete", "", 1000)
            }
        }
        val fakeVcs = object : VcsProvenanceService(project) {
            override fun currentCommit(): String? = "latex123"
            override fun isDirty(): Boolean = false
        }
        project.replaceService(ExecutionService::class.java, fakeExec, testRootDisposable)
        project.replaceService(VcsProvenanceService::class.java, fakeVcs, testRootDisposable)
    }

    fun testLaTeXGoldenPath() {
        setupProject()
        installFakes()

        // Step 1-2: Build provenance graph
        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        val graph = graphService.graph()
        assertEquals(1, graph.producers.size)
        assertEquals("train", graph.producers[0].id)
        assertEquals(2, graph.producers[0].artifacts.size)

        // Should have LaTeX bindings
        val figBindings = graph.bindings.filter { it.kind == ArtifactKind.FIGURE }
        val valBindings = graph.bindings.filter { it.kind == ArtifactKind.VALUE }
        assertTrue("Should find figure binding in .tex", figBindings.isNotEmpty())
        assertTrue("Should find value binding in .tex", valBindings.isNotEmpty())
        assertTrue(figBindings[0].manuscriptPath.endsWith(".tex"))
        assertTrue(valBindings[0].manuscriptPath.endsWith(".tex"))

        // Initially NEVER_PRODUCED
        val detector = project.service<StalenessDetector>()
        val initialStale = detector.allStale()
        assertEquals(2, initialStale.size)
        assertTrue(initialStale.all { it.reason == StaleReason.NEVER_PRODUCED })

        // Step 3: Initial production
        val propagation = project.service<PropagationService>()
        val initialResult = propagation.regenerateProducer("train", EmptyProgressIndicator())
        assertEquals(0, initialResult.executed.exitCode)

        // Generated values file should exist
        val valuesFile = myFixture.findFileInTempDir("acadus-values.tex")
        assertNotNull("acadus-values.tex should be created", valuesFile)
        val valuesContent = String(valuesFile!!.contentsToByteArray())
        assertTrue("Should contain acc value", valuesContent.contains("acadus@acc"))
        assertTrue("Should contain 92.40", valuesContent.contains("92.40"))

        // After initial production, should be fresh
        val freshStale = detector.allStale()
        assertEquals("All artifacts should be fresh", 0, freshStale.size)

        // Step 4: Edit script (change hyperparameter)
        WriteAction.runAndWait<Exception> {
            project.guessProjectDir()!!
                .findFileByRelativePath("scripts/train.py")!!
                .setBinaryContent("SEED = 0\nEPOCHS = 20\nLR = 0.08\n".toByteArray())
        }

        val staleAfterEdit = detector.recomputeAfterChange(setOf("scripts/train.py"))
        assertEquals(2, staleAfterEdit.size)
        assertTrue(staleAfterEdit.all { it.reason == StaleReason.INPUT_CHANGED })

        // Step 5: Regenerate
        val result = propagation.regenerateProducer("train", EmptyProgressIndicator())
        assertEquals(0, result.executed.exitCode)
        assertEquals(2, result.updatedArtifacts.size)

        // Figure should be updated
        val figUpdate = result.updatedArtifacts.first { it.artifactId == "fig_loss" }
        assertTrue("Figure should be marked changed", figUpdate.changed)

        // Generated values file should be updated
        val updatedValues = String(myFixture.findFileInTempDir("acadus-values.tex")!!.contentsToByteArray())
        assertTrue("Should contain 93.85", updatedValues.contains("93.85"))
        assertFalse("Should not contain old 92.40", updatedValues.contains("92.40"))

        // Step 6: LaTeX manuscript should NOT be modified
        val mainTex = String(myFixture.findFileInTempDir("paper/main.tex")!!.contentsToByteArray())
        assertTrue("Manuscript should still have \\acadusvalue{acc}", mainTex.contains("\\acadusvalue{acc}"))
        assertFalse("Manuscript should NOT have inline value", mainTex.contains("93.85"))

        // Step 7: Provenance recorded
        val fp = graphService.graph().fingerprints["train"]
        assertNotNull(fp)
        assertEquals("latex123", fp!!.producedAtCommit)
        assertTrue(fp.inputsHash.startsWith("sha256:"))

        // Step 8: Claim grounding
        graphService.rebuild()
        val grounding = project.service<ClaimGroundingService>()
        val groundingProblems = grounding.verifyValues()
        assertEquals("Values should match after propagation", 0, groundingProblems.size)
    }

    fun testLaTeXAndMarkdownCoexist() {
        setupProject()
        myFixture.addFileToProject("paper/manuscript.md",
            "Accuracy is <!--acadus:value id=acc-->92.40%<!--/acadus:value-->.\n")

        val fakeExec = object : ExecutionService(project) {
            override fun runScript(script: String, indicator: com.intellij.openapi.progress.ProgressIndicator): ExecutionResult {
                val baseDir = project.guessProjectDir()!!
                WriteAction.runAndWait<Exception> {
                    baseDir.findFileByRelativePath("figures/loss.pdf")!!
                        .setBinaryContent("new-pdf".toByteArray())
                    baseDir.findFileByRelativePath("results/metrics.json")!!
                        .setBinaryContent("""{"accuracy": 0.9385}""".toByteArray())
                }
                return ExecutionResult(0, "", "", 50)
            }
        }
        val fakeVcs = object : VcsProvenanceService(project) {
            override fun currentCommit(): String? = "mix123"
            override fun isDirty(): Boolean = false
        }
        project.replaceService(ExecutionService::class.java, fakeExec, testRootDisposable)
        project.replaceService(VcsProvenanceService::class.java, fakeVcs, testRootDisposable)

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        // Should have bindings from both formats
        val graph = graphService.graph()
        val texBindings = graph.bindings.filter { it.manuscriptPath.endsWith(".tex") }
        val mdBindings = graph.bindings.filter { it.manuscriptPath.endsWith(".md") }
        assertTrue("Should have LaTeX bindings", texBindings.isNotEmpty())
        assertTrue("Should have Markdown bindings", mdBindings.isNotEmpty())

        // Propagate
        val propagation = project.service<PropagationService>()
        propagation.regenerateProducer("train", EmptyProgressIndicator())

        // Markdown should be updated inline
        val mdFile = myFixture.findFileInTempDir("paper/manuscript.md")!!
        val mdContent = String(mdFile.contentsToByteArray())
        assertTrue("Markdown should have 93.85%", mdContent.contains("93.85%"))

        // LaTeX should get generated values file
        val valuesFile = myFixture.findFileInTempDir("acadus-values.tex")!!
        val valuesContent = String(valuesFile.contentsToByteArray())
        assertTrue("Values file should have 93.85", valuesContent.contains("93.85"))

        // LaTeX manuscript untouched
        val texContent = String(myFixture.findFileInTempDir("paper/main.tex")!!.contentsToByteArray())
        assertTrue("LaTeX should still have \\acadusvalue", texContent.contains("\\acadusvalue{acc}"))
    }
}
