package com.jetbrains.acadus

import com.intellij.openapi.application.WriteAction
import com.intellij.openapi.components.service
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.progress.EmptyProgressIndicator
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.intellij.testFramework.replaceService
import com.jetbrains.acadus.adapters.ExecutionService
import com.jetbrains.acadus.adapters.VcsProvenanceService
import com.jetbrains.acadus.engine.FingerprintService
import com.jetbrains.acadus.engine.PropagationService
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.model.ExecutionResult
import com.jetbrains.acadus.model.Fingerprint

class PropagationServiceTest : BasePlatformTestCase() {

    override fun setUp() {
        super.setUp()
        project.basePath?.let { path ->
            java.io.File(path, ".acadus/graph.json").delete()
        }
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
                    path: figures/loss.png
                  - id: acc
                    kind: value
                    path: results/metrics.json
                    selector: $.accuracy
                    format: ".2%"
        """.trimIndent())
        myFixture.addFileToProject("scripts/train.py", "print('train')")
        myFixture.addFileToProject("data/raw.csv", "x,y\n1,2")
        myFixture.addFileToProject("figures/loss.png", "old-image-data")
        myFixture.addFileToProject("results/metrics.json", """{"accuracy": 0.924}""")
        myFixture.addFileToProject("paper/main.tex", """
            \documentclass{article}
            \usepackage{graphicx}
            \usepackage{acadus}
            \begin{document}
            \begin{figure}
            % acadus:figure id=fig_loss
            \includegraphics{figures/loss.png}
            \caption{Training loss}
            \end{figure}

            The model reached an accuracy of \acadusvalue{acc} on the held-out set.
            \end{document}
        """.trimIndent())
    }

    private fun installFakes() {
        val fakeExecution = object : ExecutionService(project) {
            override fun runScript(script: String, indicator: com.intellij.openapi.progress.ProgressIndicator): ExecutionResult {
                val baseDir = project.guessProjectDir()!!
                WriteAction.runAndWait<Exception> {
                    baseDir.findFileByRelativePath("figures/loss.png")!!
                        .setBinaryContent("new-image-data".toByteArray())
                    baseDir.findFileByRelativePath("results/metrics.json")!!
                        .setBinaryContent("""{"accuracy": 0.9385}""".toByteArray())
                }
                return ExecutionResult(0, "Success", "", 100)
            }
        }

        val fakeVcs = object : VcsProvenanceService(project) {
            override fun currentCommit(): String? = "a1b2c3d"
            override fun isDirty(): Boolean = false
        }

        project.replaceService(ExecutionService::class.java, fakeExecution, testRootDisposable)
        project.replaceService(VcsProvenanceService::class.java, fakeVcs, testRootDisposable)
    }

    fun testPropagationUpdatesValueBinding() {
        setupProject()
        installFakes()

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        // Record initial fingerprint so the producer is considered "previously produced"
        val fingerprintService = FingerprintService(project)
        val producer = graphService.graph().producers.first()
        val fingerprint = Fingerprint(
            producerId = "train",
            inputsHash = fingerprintService.inputsHash(producer),
            outputsHash = producer.artifacts.associate { it.id to fingerprintService.outputHash(it) },
            producedAtCommit = "old123",
            producedAtIso = "2026-06-01T00:00:00Z"
        )
        graphService.updateFingerprint("train", fingerprint)

        val propagation = project.service<PropagationService>()
        val indicator = EmptyProgressIndicator()
        val result = propagation.regenerateProducer("train", indicator)

        assertEquals(0, result.executed.exitCode)
        assertEquals(2, result.updatedArtifacts.size)

        // Check the generated LaTeX values file was updated
        val valuesFile = myFixture.findFileInTempDir("acadus-values.tex")!!
        val updatedText = String(valuesFile.contentsToByteArray())

        assertTrue("Values file should contain new value 93.85",
            updatedText.contains("93.85"))
        assertFalse("Values file should not contain old value 92.40",
            updatedText.contains("92.40"))
        assertTrue("Values file should define acadus@acc",
            updatedText.contains("acadus@acc"))

        // Manuscript itself should remain untouched
        val mainTex = String(myFixture.findFileInTempDir("paper/main.tex")!!.contentsToByteArray())
        assertTrue("Manuscript should still reference \\acadusvalue{acc}",
            mainTex.contains("\\acadusvalue{acc}"))
    }

    fun testPropagationRecordsFingerprint() {
        setupProject()
        installFakes()

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        val propagation = project.service<PropagationService>()
        val indicator = EmptyProgressIndicator()
        propagation.regenerateProducer("train", indicator)

        val fp = graphService.graph().fingerprints["train"]
        assertNotNull("Fingerprint should be recorded", fp)
        assertEquals("a1b2c3d", fp!!.producedAtCommit)
        assertNotNull(fp.producedAtIso)
        assertTrue(fp.inputsHash.startsWith("sha256:"))
        assertEquals(2, fp.outputsHash.size)
    }

    fun testPropagationProducesRewrite() {
        setupProject()
        installFakes()

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        // Record initial fingerprint
        val fingerprintService = FingerprintService(project)
        val producer = graphService.graph().producers.first()
        graphService.updateFingerprint("train", Fingerprint(
            producerId = "train",
            inputsHash = fingerprintService.inputsHash(producer),
            outputsHash = producer.artifacts.associate { it.id to fingerprintService.outputHash(it) },
            producedAtCommit = "old123",
            producedAtIso = "2026-06-01T00:00:00Z"
        ))

        val propagation = project.service<PropagationService>()
        val result = propagation.regenerateProducer("train", EmptyProgressIndicator())

        // With the no-op AI backend, the prose rewrite is just a value substitution
        // which is identical to what's already in the document after propagation.
        // No rewrite is proposed because there's no wording change for the user to approve.
        assertTrue("No-op backend should produce no rewrites (value already synced)",
            result.proposedRewrites.isEmpty())
    }

    fun testPropagationUpdatesArtifactHashes() {
        setupProject()
        installFakes()

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        val propagation = project.service<PropagationService>()
        val result = propagation.regenerateProducer("train", EmptyProgressIndicator())

        val figUpdate = result.updatedArtifacts.firstOrNull { it.artifactId == "fig_loss" }
        assertNotNull("fig_loss should be in updated artifacts", figUpdate)
        assertTrue("fig_loss should be marked as changed", figUpdate!!.changed)

        val accUpdate = result.updatedArtifacts.firstOrNull { it.artifactId == "acc" }
        assertNotNull("acc should be in updated artifacts", accUpdate)
        assertTrue("acc should be marked as changed", accUpdate!!.changed)
    }

    fun testFailedExecutionDoesNotModifyManuscript() {
        setupProject()

        val failingExecution = object : ExecutionService(project) {
            override fun runScript(script: String, indicator: com.intellij.openapi.progress.ProgressIndicator): ExecutionResult {
                return ExecutionResult(1, "", "Script error", 100)
            }
        }
        val fakeVcs = object : VcsProvenanceService(project) {
            override fun currentCommit(): String? = "abc"
            override fun isDirty(): Boolean = false
        }
        project.replaceService(ExecutionService::class.java, failingExecution, testRootDisposable)
        project.replaceService(VcsProvenanceService::class.java, fakeVcs, testRootDisposable)

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        val propagation = project.service<PropagationService>()
        val result = propagation.regenerateProducer("train", EmptyProgressIndicator())

        assertEquals(1, result.executed.exitCode)
        assertTrue(result.updatedArtifacts.isEmpty())

        val mainTex = String(myFixture.findFileInTempDir("paper/main.tex")!!.contentsToByteArray())
        assertTrue("Manuscript should still reference \\acadusvalue{acc}",
            mainTex.contains("\\acadusvalue{acc}"))
        assertNull("No values file should be generated on failure",
            myFixture.findFileInTempDir("acadus-values.tex"))
    }
}
