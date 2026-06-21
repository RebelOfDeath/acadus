package com.jetbrains.acadus

import com.intellij.openapi.application.WriteAction
import com.intellij.openapi.components.service
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.progress.EmptyProgressIndicator
import com.intellij.openapi.project.guessProjectDir
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.intellij.testFramework.replaceService
import com.jetbrains.acadus.adapters.ExecutionService
import com.jetbrains.acadus.adapters.VcsProvenanceService
import com.jetbrains.acadus.engine.*
import com.jetbrains.acadus.model.*

/**
 * Integration test covering the golden path from spec section 3 (steps 1-8).
 */
class AcceptanceTest : BasePlatformTestCase() {

    override fun setUp() {
        super.setUp()
        project.basePath?.let { java.io.File(it, ".acadus/graph.json").delete() }
    }

    private fun setupAcceptanceProject() {
        myFixture.addFileToProject(".acadus/manifest.yaml", """
            version: 1
            producers:
              - id: train
                script: scripts/train.py
                inputs: [data/raw.csv, scripts/train.py]
                artifacts:
                  - id: fig_loss
                    kind: figure
                    path: figures/loss.png
                  - id: acc
                    kind: value
                    path: results/metrics.json
                    selector: $.accuracy
                    format: ".2%"
        """.trimIndent())
        myFixture.addFileToProject("scripts/train.py",
            "SEED = 0\nEPOCHS = 20\nLR = 0.05\n")
        myFixture.addFileToProject("data/raw.csv", "x,y\n1,2\n2,4\n3,5")
        myFixture.addFileToProject("figures/loss.png", "initial-image-data")
        myFixture.addFileToProject("results/metrics.json", """{"accuracy": 0.924}""")
        myFixture.addFileToProject("paper/manuscript.md",
            "# Results\n\n" +
            "<!-- acadus:figure id=fig_loss -->\n" +
            "![Training loss over epochs](../figures/loss.png)\n\n" +
            "The model reached an accuracy of <!--acadus:value id=acc-->92.40%<!--/acadus:value--> on the held-out set.\n"
        )
    }

    private var runCounter = 0

    private fun installFakes() {
        val fakeExecution = object : ExecutionService(project) {
            override fun runScript(script: String, indicator: com.intellij.openapi.progress.ProgressIndicator): ExecutionResult {
                runCounter++
                val baseDir = project.guessProjectDir()!!
                val imageData = if (runCounter == 1) "loss-curve-lr005" else "loss-curve-lr008"
                val accuracy = if (runCounter == 1) "0.924" else "0.9385"
                WriteAction.runAndWait<Exception> {
                    baseDir.findFileByRelativePath("figures/loss.png")!!
                        .setBinaryContent(imageData.toByteArray())
                    baseDir.findFileByRelativePath("results/metrics.json")!!
                        .setBinaryContent("""{"accuracy": $accuracy}""".toByteArray())
                }
                return ExecutionResult(0, "Training complete", "", 1500)
            }
        }
        val fakeVcs = object : VcsProvenanceService(project) {
            override fun currentCommit(): String? = "a1b2c3d"
            override fun isDirty(): Boolean = false
        }
        project.replaceService(ExecutionService::class.java, fakeExecution, testRootDisposable)
        project.replaceService(VcsProvenanceService::class.java, fakeVcs, testRootDisposable)
    }

    /**
     * Golden path steps 1-8 from the spec.
     */
    fun testGoldenPath() {
        // Step 1: Open project with manifest, scripts, data, manuscript
        setupAcceptanceProject()
        installFakes()

        // Step 2: Build provenance graph
        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        val graph = graphService.graph()
        assertEquals(1, graph.producers.size)
        assertEquals("train", graph.producers[0].id)
        assertEquals(2, graph.producers[0].artifacts.size)
        assertEquals(2, graph.bindings.size)

        // Initially no fingerprints → NEVER_PRODUCED
        val detector = project.service<StalenessDetector>()
        val initialStale = detector.allStale()
        assertEquals(2, initialStale.size)
        assertTrue(initialStale.all { it.reason == StaleReason.NEVER_PRODUCED })

        // Simulate initial production to establish baseline
        val propagation = project.service<PropagationService>()
        val initialResult = propagation.regenerateProducer("train", EmptyProgressIndicator())
        assertEquals(0, initialResult.executed.exitCode)

        // After initial production, everything should be fresh
        val freshStale = detector.allStale()
        assertEquals("All artifacts should be fresh after production", 0, freshStale.size)

        // Step 3: Edit train.py (change hyperparameter)
        WriteAction.runAndWait<Exception> {
            project.guessProjectDir()!!
                .findFileByRelativePath("scripts/train.py")!!
                .setBinaryContent("SEED = 0\nEPOCHS = 20\nLR = 0.08\n".toByteArray())
        }

        // Recompute staleness after script change
        val staleAfterEdit = detector.recomputeAfterChange(setOf("scripts/train.py"))
        assertEquals(2, staleAfterEdit.size)
        assertTrue("fig_loss should be stale",
            staleAfterEdit.any { it.artifactId == "fig_loss" && it.reason == StaleReason.INPUT_CHANGED })
        assertTrue("acc should be stale",
            staleAfterEdit.any { it.artifactId == "acc" && it.reason == StaleReason.INPUT_CHANGED })

        // Step 4-5: Regenerate
        val result = propagation.regenerateProducer("train", EmptyProgressIndicator())
        assertEquals(0, result.executed.exitCode)
        assertEquals(2, result.updatedArtifacts.size)

        // Verify figure was updated
        val figUpdate = result.updatedArtifacts.first { it.artifactId == "fig_loss" }
        assertTrue("Figure should be marked changed", figUpdate.changed)

        // Verify value was updated in manuscript
        val manuscriptFile = myFixture.findFileInTempDir("paper/manuscript.md")!!
        val document = FileDocumentManager.getInstance().getDocument(manuscriptFile)!!
        val updatedText = document.text
        assertTrue("Manuscript should contain 93.85%", updatedText.contains("93.85%"))
        assertFalse("Manuscript should not contain old 92.40%", updatedText.contains("92.40%"))
        assertTrue("Value anchors preserved", updatedText.contains("<!--acadus:value id=acc-->"))
        assertTrue("Close anchor preserved", updatedText.contains("<!--/acadus:value-->"))

        // Step 6: Proposed rewrite produced
        assertTrue("Should have proposed rewrites", result.proposedRewrites.isNotEmpty())
        val rewrite = result.proposedRewrites[0]
        assertTrue("Original should contain old value", rewrite.originalSentence.contains("92.40%"))
        assertTrue("Proposed should contain new value", rewrite.proposedSentence.contains("93.85%"))

        // Step 7: Provenance recorded
        val fp = graphService.graph().fingerprints["train"]
        assertNotNull("Fingerprint should be recorded", fp)
        assertEquals("a1b2c3d", fp!!.producedAtCommit)
        assertTrue(fp.inputsHash.startsWith("sha256:"))
        assertNotNull(fp.producedAtIso)

        // Step 8: Claim grounding
        graphService.rebuild()
        val grounding = project.service<ClaimGroundingService>()
        val groundingProblems = grounding.verifyValues()
        assertEquals("After propagation, values should match", 0, groundingProblems.size)
    }

    fun testCoreDemoWorksWithoutArs() {
        setupAcceptanceProject()

        val simpleFake = object : ExecutionService(project) {
            override fun runScript(script: String, indicator: com.intellij.openapi.progress.ProgressIndicator): ExecutionResult {
                val baseDir = project.guessProjectDir()!!
                WriteAction.runAndWait<Exception> {
                    baseDir.findFileByRelativePath("figures/loss.png")!!
                        .setBinaryContent("updated-image".toByteArray())
                    baseDir.findFileByRelativePath("results/metrics.json")!!
                        .setBinaryContent("""{"accuracy": 0.9385}""".toByteArray())
                }
                return ExecutionResult(0, "done", "", 100)
            }
        }
        val fakeVcs = object : VcsProvenanceService(project) {
            override fun currentCommit(): String? = "abc"
            override fun isDirty(): Boolean = false
        }
        project.replaceService(ExecutionService::class.java, simpleFake, testRootDisposable)
        project.replaceService(VcsProvenanceService::class.java, fakeVcs, testRootDisposable)

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        val propagation = project.service<PropagationService>()
        val result = propagation.regenerateProducer("train", EmptyProgressIndicator())

        assertEquals(0, result.executed.exitCode)
        assertTrue(result.updatedArtifacts.isNotEmpty())

        val manuscriptFile = myFixture.findFileInTempDir("paper/manuscript.md")!!
        val doc = FileDocumentManager.getInstance().getDocument(manuscriptFile)!!
        assertTrue("Value should be updated to 93.85%", doc.text.contains("93.85%"))
    }

    fun testGraphQueriesWork() {
        setupAcceptanceProject()

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        assertNotNull(graphService.producerForArtifact("fig_loss"))
        assertNotNull(graphService.producerForArtifact("acc"))
        assertNull(graphService.producerForArtifact("nonexistent"))

        assertNotNull(graphService.artifactDecl("fig_loss"))
        assertEquals(ArtifactKind.FIGURE, graphService.artifactDecl("fig_loss")!!.kind)
        assertEquals(ArtifactKind.VALUE, graphService.artifactDecl("acc")!!.kind)

        assertEquals(setOf("train"), graphService.dependentsOf("scripts/train.py"))
        assertEquals(setOf("train"), graphService.dependentsOf("data/raw.csv"))
        assertTrue(graphService.dependentsOf("unrelated.txt").isEmpty())

        val figBindings = graphService.bindingsForArtifact("fig_loss")
        assertEquals(1, figBindings.size)
        assertEquals(ArtifactKind.FIGURE, figBindings[0].kind)

        val valBindings = graphService.bindingsForArtifact("acc")
        assertEquals(1, valBindings.size)
        assertEquals("92.40%", valBindings[0].renderedText)
    }
}
