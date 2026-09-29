package com.jetbrains.acadus

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.engine.ArtifactManifestParser
import com.jetbrains.acadus.model.ArtifactKind

class ManifestParserTest : BasePlatformTestCase() {

    override fun getTestDataPath() = "src/test/testData"

    fun testParseBasicManifest() {
        myFixture.copyFileToProject("manifest/basic/.acadus/manifest.yaml", ".acadus/manifest.yaml")

        val parser = ArtifactManifestParser(project)
        val result = parser.parseManifestFile()

        assertEquals(0, result.problems.size)
        assertEquals(1, result.producers.size)

        val train = result.producers[0]
        assertEquals("train", train.id)
        assertEquals("scripts/train.py", train.script)
        assertEquals("project", train.interpreter)
        assertEquals(listOf("data/raw.csv", "scripts/train.py"), train.inputs)
        assertEquals(2, train.artifacts.size)

        val figLoss = train.artifacts[0]
        assertEquals("fig_loss", figLoss.id)
        assertEquals(ArtifactKind.FIGURE, figLoss.kind)
        assertEquals("figures/loss.png", figLoss.path)
        assertNull(figLoss.selector)
        assertNull(figLoss.format)

        val acc = train.artifacts[1]
        assertEquals("acc", acc.id)
        assertEquals(ArtifactKind.VALUE, acc.kind)
        assertEquals("results/metrics.json", acc.path)
        assertEquals("$.accuracy", acc.selector)
        assertEquals(".2%", acc.format)
    }

    private val sampleRunRecord = """
        {
          "producer_id": "train",
          "script": "scripts/train.py",
          "inputs": ["data/raw.csv", "scripts/train.py"],
          "artifacts": [
            {"id": "fig_loss", "kind": "figure", "path": "figures/loss.png"},
            {"id": "acc", "kind": "value", "path": "results/metrics.json", "selector": "$.accuracy", "format": ".2%"}
          ],
          "exit_code": 0,
          "env_signature": {
            "python_version": "3.11.5",
            "interpreter_path": "/usr/bin/python3",
            "deps_hash": "sha256:abc123"
          },
          "timestamp": "2026-06-21T10:00:00"
        }
    """.trimIndent()

    fun testParseRunRecords() {
        myFixture.addFileToProject(".acadus/runs/train-20260621.json", sampleRunRecord)

        val parser = ArtifactManifestParser(project)
        val result = parser.parseRunRecords()

        assertEquals(0, result.problems.size)
        assertEquals(1, result.producers.size)

        val train = result.producers[0]
        assertEquals("train", train.id)
        assertEquals(2, train.artifacts.size)

        val artifactIds = train.artifacts.map { it.id }.toSet()
        assertTrue("fig_loss" in artifactIds)
        assertTrue("acc" in artifactIds)
    }

    fun testRunRecordsOverrideManifest() {
        myFixture.copyFileToProject(
            "manifest/with-runs/.acadus/manifest.yaml",
            ".acadus/manifest.yaml"
        )
        myFixture.addFileToProject(".acadus/runs/train-20260621.json", sampleRunRecord)

        val parser = ArtifactManifestParser(project)
        val result = parser.parse()

        assertEquals(0, result.problems.size)
        assertEquals(1, result.producers.size)

        val train = result.producers[0]
        // Run record has 2 artifacts (fig_loss + acc), manifest only has 1 (fig_loss)
        // Run record should override, so we get 2 artifacts
        assertEquals(2, train.artifacts.size)
        assertEquals(listOf("data/raw.csv", "scripts/train.py"), train.inputs)
    }

    fun testRunRecordKeepsManifestExecutionConfigAndDeclarations() {
        myFixture.addFileToProject(
            ".acadus/manifest.yaml",
            """
            version: 1
            producers:
              - id: train
                script: scripts/train.py
                interpreter: /opt/venv/bin/python
                args: [--epochs, "3"]
                env: {SEED: "7"}
                cwd: experiments
                inputs: [data/raw.csv]
                artifacts:
                  - id: acc
                    kind: value
                    path: results/metrics.json
                    selector: $.test_accuracy
            """.trimIndent()
        )
        // The run predates the selector change above and also declared fig_loss at runtime.
        myFixture.addFileToProject(".acadus/runs/train-20260621.json", sampleRunRecord)

        val train = ArtifactManifestParser(project).parse().producers.single()

        assertEquals("/opt/venv/bin/python", train.interpreter)
        assertEquals(listOf("--epochs", "3"), train.args)
        assertEquals(mapOf("SEED" to "7"), train.env)
        assertEquals("experiments", train.cwd)
        assertEquals("$.test_accuracy", train.artifacts.first { it.id == "acc" }.selector)
        assertEquals(listOf("acc", "fig_loss"), train.artifacts.map { it.id })
        assertEquals(listOf("data/raw.csv", "scripts/train.py"), train.inputs)
    }

    fun testDuplicateProducerIdReported() {
        myFixture.copyFileToProject(
            "manifest/duplicates/.acadus/manifest.yaml",
            ".acadus/manifest.yaml"
        )

        val parser = ArtifactManifestParser(project)
        val result = parser.parse()

        val dupProducerProblems = result.problems.filter { "Duplicate producer id" in it.message }
        assertTrue("Expected duplicate producer id problem", dupProducerProblems.isNotEmpty())
    }

    fun testDuplicateArtifactIdReported() {
        myFixture.copyFileToProject(
            "manifest/duplicate-artifacts/.acadus/manifest.yaml",
            ".acadus/manifest.yaml"
        )

        val parser = ArtifactManifestParser(project)
        val result = parser.parse()

        val dupArtifactProblems = result.problems.filter { "Duplicate artifact id" in it.message }
        assertTrue("Expected duplicate artifact id problem", dupArtifactProblems.isNotEmpty())
    }

    fun testAcceptanceProjectManifest() {
        myFixture.copyFileToProject("acceptance/.acadus/manifest.yaml", ".acadus/manifest.yaml")

        val parser = ArtifactManifestParser(project)
        val result = parser.parse()

        assertEquals(0, result.problems.size)
        assertEquals(1, result.producers.size)

        val train = result.producers[0]
        assertEquals("train", train.id)
        assertEquals("scripts/train.py", train.script)
        assertEquals(2, train.artifacts.size)

        val artifactIds = train.artifacts.map { it.id }
        assertEquals(listOf("fig_loss", "acc"), artifactIds)
    }

    fun testMissingManifestReturnsEmpty() {
        val parser = ArtifactManifestParser(project)
        val result = parser.parse()

        assertEquals(0, result.producers.size)
        assertEquals(0, result.problems.size)
    }

    fun testValuesShorthandBlock() {
        val parser = ArtifactManifestParser(project)
        val yaml = """
            version: 1
            producers:
              - id: eda
                script: scripts/eda.py
                inputs: [data/iris.csv]
                artifacts:
                  - id: fig_eda
                    kind: figure
                    path: figures/eda.png
                values:
                  path: results/eda_summary.json
                  artifacts:
                    - id: eda_n_samples
                      selector: "json:.n_samples"
                      format: "%d"
                    - id: eda_n_features
                      selector: "json:.n_features"
                      format: "%d"
        """.trimIndent()

        val result = parser.parseYamlContent(yaml, "test.yaml")

        assertEquals(0, result.problems.size)
        assertEquals(1, result.producers.size)

        val eda = result.producers[0]
        assertEquals(3, eda.artifacts.size)

        val nSamples = eda.artifacts.first { it.id == "eda_n_samples" }
        assertEquals(ArtifactKind.VALUE, nSamples.kind)
        assertEquals("results/eda_summary.json", nSamples.path)
        assertEquals("json:.n_samples", nSamples.selector)
        assertEquals("%d", nSamples.format)
    }

    fun testYamlParsingDirectly() {
        val parser = ArtifactManifestParser(project)
        val yaml = """
            version: 1
            producers:
              - id: eval
                script: scripts/eval.py
                inputs: [results/metrics.json, scripts/eval.py]
                artifacts:
                  - id: f1
                    kind: value
                    path: results/eval.json
                    selector: $.f1
                    format: ".3f"
        """.trimIndent()

        val result = parser.parseYamlContent(yaml, "test.yaml")

        assertEquals(0, result.problems.size)
        assertEquals(1, result.producers.size)

        val eval = result.producers[0]
        assertEquals("eval", eval.id)
        assertEquals("scripts/eval.py", eval.script)
        assertEquals(listOf("results/metrics.json", "scripts/eval.py"), eval.inputs)

        val f1 = eval.artifacts[0]
        assertEquals("f1", f1.id)
        assertEquals(ArtifactKind.VALUE, f1.kind)
        assertEquals("results/eval.json", f1.path)
        assertEquals("$.f1", f1.selector)
        assertEquals(".3f", f1.format)
    }
}
