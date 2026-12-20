package com.jetbrains.acadus

import com.intellij.openapi.components.service
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.engine.ProvenanceGraphService
import java.io.File

class ProvenanceGraphServiceTest : BasePlatformTestCase() {

    private val acadusDir get() = File(project.basePath!!, ".acadus")

    override fun setUp() {
        super.setUp()
        cleanCacheFiles()
    }

    override fun tearDown() {
        try {
            cleanCacheFiles()
        } finally {
            super.tearDown()
        }
    }

    private fun cleanCacheFiles() {
        File(acadusDir, "graph.json").delete()
        File(acadusDir, "graph.json.corrupt").delete()
    }

    private fun addManifest(yaml: String) {
        myFixture.addFileToProject(".acadus/manifest.yaml", yaml.trimIndent())
    }

    private val trainManifest = """
        version: 1
        producers:
          - id: train
            script: scripts/train.py
            artifacts:
              - id: acc
                kind: value
                path: results/metrics.json
    """

    private fun fingerprintJson(producerId: String) =
        """{"producerId": "$producerId", "inputsHash": "abc", "outputsHash": {}, "producedAtCommit": null, "producedAtIso": null}"""

    fun testCorruptGraphCacheIsSetAsideAndReported() {
        addManifest(trainManifest)
        acadusDir.mkdirs()
        val truncated = """{"producers": [], "bindings": [], "fingerprints": {"train": {"producerId": "tr"""
        File(acadusDir, "graph.json").writeText(truncated)

        val service = project.service<ProvenanceGraphService>()
        service.rebuild()

        assertEquals(truncated, File(acadusDir, "graph.json.corrupt").readText())
        assertTrue(service.problems.toString(), service.problems.any { "graph.json" in it.message })
    }

    fun testOneUnreadableFingerprintDoesNotCostTheOthers() {
        addManifest(trainManifest)
        acadusDir.mkdirs()
        File(acadusDir, "graph.json").writeText(
            """{"producers": [], "bindings": [], "fingerprints": {"train": ${fingerprintJson("train")}, "old": {"producerId": 42}}}"""
        )

        val service = project.service<ProvenanceGraphService>()
        val graph = service.rebuild()

        assertEquals("abc", graph.fingerprints["train"]?.inputsHash)
        assertTrue(File(acadusDir, "graph.json.corrupt").exists())
        assertTrue(service.problems.toString(), service.problems.any { "1 fingerprint entry is unreadable" in it.message })
    }

    fun testReadableGraphCacheIsNotReported() {
        addManifest(trainManifest)
        acadusDir.mkdirs()
        File(acadusDir, "graph.json").writeText(
            """{"producers": [], "bindings": [], "fingerprints": {"train": ${fingerprintJson("train")}}}"""
        )

        val service = project.service<ProvenanceGraphService>()
        val graph = service.rebuild()

        assertEquals("abc", graph.fingerprints["train"]?.inputsHash)
        assertFalse(File(acadusDir, "graph.json.corrupt").exists())
        assertTrue(service.problems.toString(), service.problems.isEmpty())
    }

    fun testManifestParseErrorIsKeptAfterRebuild() {
        addManifest("version: 1\nproducers:\n  - id: train\n    script: [unclosed\n")

        val service = project.service<ProvenanceGraphService>()
        service.rebuild()

        assertTrue(service.problems.toString(), service.problems.any { "Failed to read manifest" in it.message })
    }

    fun testDependencyCycleIsReported() {
        addManifest(
            """
            version: 1
            producers:
              - id: a
                script: scripts/a.py
                inputs: [out/b.json]
                artifacts:
                  - {id: a_val, kind: value, path: out/a.json}
              - id: b
                script: scripts/b.py
                inputs: [out/a.json]
                artifacts:
                  - {id: b_val, kind: value, path: out/b.json}
              - id: c
                script: scripts/c.py
                inputs: [out/b.json]
                artifacts:
                  - {id: c_val, kind: value, path: out/c.json}
            """
        )

        val service = project.service<ProvenanceGraphService>()
        service.rebuild()

        assertEquals(listOf(listOf("a", "b")), service.dependencyCycles())
        assertTrue(service.problems.toString(), service.problems.any { "Producers a, b" in it.message && "cycle" in it.message })
    }
}
