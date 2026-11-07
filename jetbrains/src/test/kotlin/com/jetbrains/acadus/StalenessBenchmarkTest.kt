package com.jetbrains.acadus

import com.intellij.openapi.application.WriteAction
import com.intellij.openapi.components.service
import com.intellij.openapi.vfs.VfsUtil
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.engine.FingerprintService
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.StalenessDetector
import com.jetbrains.acadus.model.Fingerprint

/**
 * How long a full staleness pass takes on a project with a large `.venv`, glob inputs, and
 * version 1 fingerprints (the shape that froze the tool window). Opt-in: runs only with
 * `ACADUS_BENCH=1`, and prints its timings.
 */
class StalenessBenchmarkTest : BasePlatformTestCase() {

    fun testFullPassOnALargeProject() {
        if (System.getenv("ACADUS_BENCH") != "1") return
        val producers = 10
        val manifest = buildString {
            appendLine("version: 1")
            appendLine("producers:")
            for (p in 0 until producers) {
                appendLine("  - id: p$p")
                appendLine("    script: scripts/p$p.py")
                appendLine("    inputs: [\"data/*.csv\", scripts/p$p.py]")
                appendLine("    artifacts:")
                appendLine("      - id: fig$p")
                appendLine("        kind: figure")
                appendLine("        path: figures/fig$p.png")
                appendLine("      - id: val$p")
                appendLine("        kind: value")
                appendLine("        path: results/m$p.json")
                appendLine("        selector: $.accuracy")
                appendLine("        format: \".2%\"")
            }
        }
        myFixture.addFileToProject(".acadus/manifest.yaml", manifest)
        for (p in 0 until producers) {
            myFixture.addFileToProject("scripts/p$p.py", "print($p)")
            myFixture.addFileToProject("figures/fig$p.png", "img$p")
            myFixture.addFileToProject("results/m$p.json", """{"accuracy": 0.9$p}""")
        }
        for (i in 0 until 20) myFixture.addFileToProject("data/d$i.csv", "x\n$i")
        val root = myFixture.findFileInTempDir(".")!!
        WriteAction.run<Exception> {
            val venv = VfsUtil.createDirectoryIfMissing(root, ".venv/lib/site-packages")
            for (pkg in 0 until 100) {
                val dir = venv.createChildDirectory(this, "pkg$pkg")
                for (f in 0 until 50) dir.createChildData(this, "m$f.py").setBinaryContent("x=$f".toByteArray())
            }
        }

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()
        val fingerprints = FingerprintService(project)
        for (producer in graphService.graph().producers) {
            graphService.updateFingerprint(
                producer.id,
                Fingerprint(producer.id, fingerprints.inputsHashV1(producer), emptyMap(), "abc", "2026-11-06T00:00:00Z", fingerprintVersion = 1)
            )
        }
        val detector = project.service<StalenessDetector>()
        detector.allStale()
        val runs = 5
        val start = System.nanoTime()
        repeat(runs) { detector.allStale() }
        val perPassMs = (System.nanoTime() - start) / 1_000_000.0 / runs
        println("ACADUS_BENCH allStale: %.1f ms per pass (%d artifacts, 5000 files in .venv)".format(perPassMs, producers * 2))
        assertTrue(detector.allStale().none { it.reason == com.jetbrains.acadus.model.StaleReason.INPUT_CHANGED })
    }
}
