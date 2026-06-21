package com.jetbrains.acadus

import com.intellij.openapi.components.service
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.engine.FingerprintService
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.StalenessDetector
import com.jetbrains.acadus.model.*

class StalenessDetectorTest : BasePlatformTestCase() {

    override fun setUp() {
        super.setUp()
        project.basePath?.let { path ->
            java.io.File(path, ".acadus/graph.json").delete()
        }
    }

    private fun setupBasicProject() {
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
        myFixture.addFileToProject("scripts/train.py", "print('hello')")
        myFixture.addFileToProject("data/raw.csv", "x,y\n1,2")
        myFixture.addFileToProject("figures/loss.png", "fake-image")
        myFixture.addFileToProject("results/metrics.json", """{"accuracy": 0.924}""")
        myFixture.addFileToProject("paper/manuscript.md", """
            <!-- acadus:figure id=fig_loss -->
            ![Loss](../figures/loss.png)

            Accuracy is <!--acadus:value id=acc-->92.40%<!--/acadus:value--> on the test set.
        """.trimIndent())
    }

    fun testNeverProduced() {
        setupBasicProject()

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        val detector = project.service<StalenessDetector>()
        val status = detector.statusFor("fig_loss")

        assertEquals(StaleReason.NEVER_PRODUCED, status.reason)
    }

    fun testNoneWhenFresh() {
        setupBasicProject()

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        // Record a fingerprint as if we just produced
        val fingerprintService = FingerprintService(project)
        val producer = graphService.graph().producers.first()
        val fingerprint = Fingerprint(
            producerId = "train",
            inputsHash = fingerprintService.inputsHash(producer),
            outputsHash = producer.artifacts.associate { it.id to fingerprintService.outputHash(it) },
            producedAtCommit = "abc123",
            producedAtIso = "2026-06-21T10:00:00Z"
        )
        graphService.updateFingerprint("train", fingerprint)

        val detector = project.service<StalenessDetector>()
        val figStatus = detector.statusFor("fig_loss")
        assertEquals(StaleReason.NONE, figStatus.reason)

        val accStatus = detector.statusFor("acc")
        assertEquals(StaleReason.NONE, accStatus.reason)
    }

    fun testInputChanged() {
        setupBasicProject()

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        // Record fingerprint
        val fingerprintService = FingerprintService(project)
        val producer = graphService.graph().producers.first()
        val fingerprint = Fingerprint(
            producerId = "train",
            inputsHash = fingerprintService.inputsHash(producer),
            outputsHash = producer.artifacts.associate { it.id to fingerprintService.outputHash(it) },
            producedAtCommit = "abc123",
            producedAtIso = "2026-06-21T10:00:00Z"
        )
        graphService.updateFingerprint("train", fingerprint)

        // Now change a script input
        myFixture.findFileInTempDir("scripts/train.py")!!.let { file ->
            com.intellij.openapi.application.WriteAction.run<Exception> {
                file.setBinaryContent("print('changed')".toByteArray())
            }
        }

        val detector = project.service<StalenessDetector>()
        val status = detector.statusFor("fig_loss")
        assertEquals(StaleReason.INPUT_CHANGED, status.reason)

        val accStatus = detector.statusFor("acc")
        assertEquals(StaleReason.INPUT_CHANGED, accStatus.reason)
    }

    fun testOutputMissing() {
        setupBasicProject()

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        // Record fingerprint
        val fingerprintService = FingerprintService(project)
        val producer = graphService.graph().producers.first()
        val fingerprint = Fingerprint(
            producerId = "train",
            inputsHash = fingerprintService.inputsHash(producer),
            outputsHash = producer.artifacts.associate { it.id to fingerprintService.outputHash(it) },
            producedAtCommit = "abc123",
            producedAtIso = "2026-06-21T10:00:00Z"
        )
        graphService.updateFingerprint("train", fingerprint)

        // Delete the output file
        com.intellij.openapi.application.WriteAction.run<Exception> {
            myFixture.findFileInTempDir("figures/loss.png")!!.delete(this)
        }

        val detector = project.service<StalenessDetector>()
        val status = detector.statusFor("fig_loss")
        assertEquals(StaleReason.OUTPUT_MISSING, status.reason)
    }

    fun testValueMismatch() {
        setupBasicProject()

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        // Record fingerprint
        val fingerprintService = FingerprintService(project)
        val producer = graphService.graph().producers.first()
        val fingerprint = Fingerprint(
            producerId = "train",
            inputsHash = fingerprintService.inputsHash(producer),
            outputsHash = producer.artifacts.associate { it.id to fingerprintService.outputHash(it) },
            producedAtCommit = "abc123",
            producedAtIso = "2026-06-21T10:00:00Z"
        )
        graphService.updateFingerprint("train", fingerprint)

        // The manuscript says 92.40% but let's change the source to a different value
        // while keeping inputs hash the same (simulate: output changed externally)
        // Actually: change the manuscript binding text to mismatch
        // Rebuild to pick up new binding text
        com.intellij.openapi.application.WriteAction.run<Exception> {
            myFixture.findFileInTempDir("paper/manuscript.md")!!.setBinaryContent("""
                <!-- acadus:figure id=fig_loss -->
                ![Loss](../figures/loss.png)

                Accuracy is <!--acadus:value id=acc-->99.99%<!--/acadus:value--> on the test set.
            """.trimIndent().toByteArray())
        }
        graphService.rebuild()

        val detector = project.service<StalenessDetector>()
        val status = detector.statusFor("acc")
        assertEquals(StaleReason.VALUE_MISMATCH, status.reason)
    }

    fun testAllStale() {
        setupBasicProject()

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        val detector = project.service<StalenessDetector>()
        val allStale = detector.allStale()

        assertEquals(2, allStale.size)
        assertTrue(allStale.all { it.reason == StaleReason.NEVER_PRODUCED })
    }

    fun testRecomputeAfterChange() {
        setupBasicProject()

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        // Record fingerprint
        val fingerprintService = FingerprintService(project)
        val producer = graphService.graph().producers.first()
        val fingerprint = Fingerprint(
            producerId = "train",
            inputsHash = fingerprintService.inputsHash(producer),
            outputsHash = producer.artifacts.associate { it.id to fingerprintService.outputHash(it) },
            producedAtCommit = "abc123",
            producedAtIso = "2026-06-21T10:00:00Z"
        )
        graphService.updateFingerprint("train", fingerprint)

        // Change the script
        com.intellij.openapi.application.WriteAction.run<Exception> {
            myFixture.findFileInTempDir("scripts/train.py")!!.setBinaryContent("print('v2')".toByteArray())
        }

        val detector = project.service<StalenessDetector>()
        val staleAfter = detector.recomputeAfterChange(setOf("scripts/train.py"))

        assertEquals(2, staleAfter.size)
        assertTrue(staleAfter.all { it.reason == StaleReason.INPUT_CHANGED })

        val artifactIds = staleAfter.map { it.artifactId }.toSet()
        assertTrue("fig_loss" in artifactIds)
        assertTrue("acc" in artifactIds)
    }

    fun testDependentsOf() {
        setupBasicProject()

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        val deps = graphService.dependentsOf("scripts/train.py")
        assertEquals(setOf("train"), deps)

        val dataDeps = graphService.dependentsOf("data/raw.csv")
        assertEquals(setOf("train"), dataDeps)

        val noDeps = graphService.dependentsOf("unrelated.txt")
        assertTrue(noDeps.isEmpty())
    }
}
