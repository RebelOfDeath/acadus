package com.jetbrains.acadus

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.engine.ManifestWriteService
import com.jetbrains.acadus.model.ArtifactDecl
import com.jetbrains.acadus.model.ArtifactKind
import org.yaml.snakeyaml.Yaml
import java.io.File
import java.nio.file.Files

class ManifestWriteServiceTest : BasePlatformTestCase() {

    private lateinit var manifest: File

    override fun setUp() {
        super.setUp()
        // The light fixture's project dir is in-memory, but the service writes through java.io.
        manifest = File(Files.createTempDirectory("acadus-manifest").toFile(), ".acadus/manifest.yaml")
        manifest.parentFile.mkdirs()
    }

    override fun tearDown() {
        try {
            manifest.parentFile.parentFile.deleteRecursively()
        } finally {
            super.tearDown()
        }
    }

    private fun service() = object : ManifestWriteService(project) {
        override fun manifestFile(): File = manifest
    }

    private val artifact = ArtifactDecl("fig_new", ArtifactKind.FIGURE, "figures/new.png")

    fun testInvalidYamlIsLeftUntouched() {
        val original = "version: 1\nproducers:\n  - id: train\n    script: [unclosed\n"
        manifest.writeText(original)

        assertThrows(ManifestWriteService.ManifestUnreadableException::class.java) {
            service().declareArtifact("scripts/train.py", "train", artifact)
        }
        assertEquals(original, manifest.readText())
    }

    fun testNonMappingManifestIsLeftUntouched() {
        val original = "- just\n- a list\n"
        manifest.writeText(original)

        assertThrows(ManifestWriteService.ManifestUnreadableException::class.java) {
            service().declareArtifact("scripts/train.py", "train", artifact)
        }
        assertEquals(original, manifest.readText())
    }

    fun testProducersThatIsNotAListIsLeftUntouched() {
        val original = "version: 1\nproducers: oops\n"
        manifest.writeText(original)

        assertThrows(ManifestWriteService.ManifestUnreadableException::class.java) {
            service().declareArtifact("scripts/train.py", "train", artifact)
        }
        assertEquals(original, manifest.readText())
    }

    fun testValidManifestKeepsExistingEntriesAndUnknownKeys() {
        manifest.writeText(
            """
            version: 1
            owner: lab-a
            producers:
              - id: train
                script: scripts/train.py
                interpreter: /opt/venv/bin/python
                artifacts:
                  - id: fig_loss
                    kind: figure
                    path: figures/loss.png
            """.trimIndent()
        )

        val outcome = service().declareArtifact("scripts/train.py", "train", artifact)

        assertFalse(outcome.created)
        @Suppress("UNCHECKED_CAST")
        val doc = Yaml().load<Map<String, Any>>(manifest.readText())
        assertEquals("lab-a", doc["owner"])
        val train = (doc["producers"] as List<Map<String, Any>>).single()
        assertEquals("/opt/venv/bin/python", train["interpreter"])
        assertEquals(listOf("fig_loss", "fig_new"), (train["artifacts"] as List<Map<String, Any>>).map { it["id"] })
    }
}
