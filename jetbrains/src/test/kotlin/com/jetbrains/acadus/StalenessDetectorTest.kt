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
        myFixture.addFileToProject("paper/main.tex", """
            \documentclass{article}
            \usepackage{graphicx}
            \usepackage{acadus}
            \begin{document}
            \begin{figure}
            % acadus:figure id=fig_loss
            \includegraphics{figures/loss.png}
            \caption{Loss}
            \end{figure}

            Accuracy is \acadusvalue{acc} on the test set.
            \end{document}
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

    fun testFingerprintRecordedUnderLegacySignatureStaysFresh() {
        setupBasicProject()

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        // As written before signatures became per producer and dropped the LaTeX engine.
        val fingerprintService = FingerprintService(project)
        val producer = graphService.graph().producers.first()
        graphService.updateFingerprint("train", Fingerprint(
            producerId = "train",
            inputsHash = fingerprintService.legacyInputsHash(producer),
            outputsHash = producer.artifacts.associate { it.id to fingerprintService.outputHash(it) },
            producedAtCommit = "abc123",
            producedAtIso = "2026-06-21T10:00:00Z"
        ))

        assertFalse(fingerprintService.legacyInputsHash(producer) == fingerprintService.inputsHash(producer))
        assertEquals(StaleReason.NONE, project.service<StalenessDetector>().statusFor("fig_loss", fresh = true).reason)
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

        // The generated values file says 99.99% but the source (metrics.json) still says 92.40%.
        // A LaTeX value binding's renderedText comes only from acadus-values.tex, so we
        // simulate a hand-edited/out-of-sync generated file to trigger VALUE_MISMATCH.
        myFixture.addFileToProject(
            "acadus-values.tex",
            "\\expandafter\\def\\csname acadus@acc\\endcsname{99.99\\%}\n"
        )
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
