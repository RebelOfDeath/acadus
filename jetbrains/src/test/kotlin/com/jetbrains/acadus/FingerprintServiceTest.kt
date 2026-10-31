package com.jetbrains.acadus

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.engine.FingerprintService
import com.jetbrains.acadus.engine.JsonSelector
import com.jetbrains.acadus.model.ArtifactDecl
import com.jetbrains.acadus.model.ArtifactKind
import com.jetbrains.acadus.model.Producer

class FingerprintServiceTest : BasePlatformTestCase() {

    fun testChangingScriptChangesInputsHash() {
        myFixture.addFileToProject("scripts/train.py", "print('v1')")
        myFixture.addFileToProject("data/raw.csv", "x,y\n1,2")

        val producer = Producer(
            id = "train",
            script = "scripts/train.py",
            inputs = listOf("data/raw.csv", "scripts/train.py"),
            artifacts = emptyList()
        )

        val service = FingerprintService(project)
        val hash1 = service.inputsHash(producer)

        // Change the script
        myFixture.findFileInTempDir("scripts/train.py")!!.let { file ->
            com.intellij.openapi.application.WriteAction.run<Exception> {
                file.setBinaryContent("print('v2')".toByteArray())
            }
        }
        service.invalidateCache()

        val hash2 = service.inputsHash(producer)

        assertNotSame("Hash should change when script changes", hash1, hash2)
        assertTrue(hash1.startsWith("sha256:"))
        assertTrue(hash2.startsWith("sha256:"))
    }

    fun testLatexEngineSettingDoesNotChangeInputsHash() {
        // A script no rebuild has seen, so the signature is computed on each call and not cached.
        myFixture.addFileToProject("scripts/engine_probe.py", "print('v1')")
        val producer = Producer(id = "engine_probe", script = "scripts/engine_probe.py", artifacts = emptyList())
        val state = com.jetbrains.acadus.settings.AcadusSettings.getInstance().state
        val previous = state.latexEngine
        try {
            state.latexEngine = com.jetbrains.acadus.settings.LaTeXEngine.LATEXMK
            val before = FingerprintService(project).inputsHash(producer)
            state.latexEngine = com.jetbrains.acadus.settings.LaTeXEngine.XELATEX
            val after = FingerprintService(project).inputsHash(producer)

            assertEquals("the script can't observe the LaTeX engine, so it must not mark outputs stale", before, after)
        } finally {
            state.latexEngine = previous
        }
    }

    fun testInterpreterPathIsNotPartOfTheInputsHashButItsVersionIs() {
        myFixture.addFileToProject("scripts/train.py", "print('v1')")
        val service = FingerprintService(project)
        val a = Producer(id = "train", script = "scripts/train.py", interpreter = "/opt/env-a/bin/python", artifacts = emptyList())
        // Neither interpreter exists, so both are `python=unknown`; their paths belong to one machine and are not hashed.
        val b = a.copy(interpreter = "/opt/env-b/bin/python")

        assertEquals(service.inputsHash(a), service.inputsHash(b))
        assertFalse("/opt/env-a" in service.environmentIdentityFor(a).identity)
        // The version 1 hash did tell the paths apart; fingerprints written under it are still checked that way.
        assertFalse(service.inputsHashV1(a) == service.inputsHashV1(b))

        val other = com.jetbrains.acadus.model.EnvironmentIdentity("bare", "python=3.11.9")
        assertFalse(service.inputsHash(a, other) == service.inputsHash(a))
    }

    fun testChangingUnrelatedFileDoesNotChangeInputsHash() {
        myFixture.addFileToProject("scripts/train.py", "print('v1')")
        myFixture.addFileToProject("data/raw.csv", "x,y\n1,2")
        myFixture.addFileToProject("unrelated.txt", "hello")

        val producer = Producer(
            id = "train",
            script = "scripts/train.py",
            inputs = listOf("data/raw.csv", "scripts/train.py"),
            artifacts = emptyList()
        )

        val service = FingerprintService(project)
        val hash1 = service.inputsHash(producer)

        // Change unrelated file
        myFixture.findFileInTempDir("unrelated.txt")!!.let { file ->
            com.intellij.openapi.application.WriteAction.run<Exception> {
                file.setBinaryContent("world".toByteArray())
            }
        }
        service.invalidateCache()

        val hash2 = service.inputsHash(producer)

        assertEquals("Hash should not change for unrelated file changes", hash1, hash2)
    }

    fun testScriptIsImplicitInput() {
        myFixture.addFileToProject("scripts/train.py", "print('v1')")
        myFixture.addFileToProject("data/raw.csv", "x,y\n1,2")

        val producerWithScript = Producer(
            id = "train",
            script = "scripts/train.py",
            inputs = listOf("data/raw.csv", "scripts/train.py"),
            artifacts = emptyList()
        )

        val producerWithoutScript = Producer(
            id = "train",
            script = "scripts/train.py",
            inputs = listOf("data/raw.csv"),
            artifacts = emptyList()
        )

        val service = FingerprintService(project)
        val hash1 = service.inputsHash(producerWithScript)
        val hash2 = service.inputsHash(producerWithoutScript)

        assertEquals("Script is always an implicit input", hash1, hash2)
    }

    fun testValueArtifactHashTracksSelectedValue() {
        myFixture.addFileToProject("results/metrics.json", """{"accuracy": 0.924, "loss": 0.3}""")

        val accArtifact = ArtifactDecl(
            id = "acc", kind = ArtifactKind.VALUE,
            path = "results/metrics.json", selector = "$.accuracy", format = ".2%"
        )

        val service = FingerprintService(project)
        val hash1 = service.outputHash(accArtifact)

        // Change an unrelated value in the same file
        myFixture.findFileInTempDir("results/metrics.json")!!.let { file ->
            com.intellij.openapi.application.WriteAction.run<Exception> {
                file.setBinaryContent("""{"accuracy": 0.924, "loss": 0.1}""".toByteArray())
            }
        }
        service.invalidateCache()

        val hash2 = service.outputHash(accArtifact)

        assertEquals("Hash should not change when only unrelated values change", hash1, hash2)

        // Now change the selected value
        myFixture.findFileInTempDir("results/metrics.json")!!.let { file ->
            com.intellij.openapi.application.WriteAction.run<Exception> {
                file.setBinaryContent("""{"accuracy": 0.9385, "loss": 0.1}""".toByteArray())
            }
        }
        service.invalidateCache()

        val hash3 = service.outputHash(accArtifact)

        assertNotSame("Hash should change when selected value changes", hash1, hash3)
    }

    fun testFigureArtifactHashesWholeFile() {
        myFixture.addFileToProject("figures/loss.png", "fake-image-data-v1")

        val figArtifact = ArtifactDecl(
            id = "fig_loss", kind = ArtifactKind.FIGURE,
            path = "figures/loss.png"
        )

        val service = FingerprintService(project)
        val hash1 = service.outputHash(figArtifact)

        myFixture.findFileInTempDir("figures/loss.png")!!.let { file ->
            com.intellij.openapi.application.WriteAction.run<Exception> {
                file.setBinaryContent("fake-image-data-v2".toByteArray())
            }
        }
        service.invalidateCache()

        val hash2 = service.outputHash(figArtifact)

        assertNotSame("Figure hash should change when file changes", hash1, hash2)
    }

    fun testJsonSelectorExtract() {
        assertEquals("0.924", JsonSelector.extract("""{"accuracy": 0.924}""", "$.accuracy"))
        assertEquals("hello", JsonSelector.extract("""{"a": {"b": "hello"}}""", "$.a.b"))
        assertEquals("42", JsonSelector.extract("""{"items": [42, 43]}""", "$.items[0]"))
        assertNull(JsonSelector.extract("""{"accuracy": 0.924}""", "$.missing"))
    }

    fun testJsonSelectorExtractAcceptsJsonPrefix() {
        // "json:" is the prefix used by docs/artifacts.md, docs/manifest.md,
        // and the project scaffolder's generated manifest — must resolve the same as "$.".
        assertEquals("0.924", JsonSelector.extract("""{"accuracy": 0.924}""", "json:.accuracy"))
        assertEquals("hello", JsonSelector.extract("""{"a": {"b": "hello"}}""", "json:.a.b"))
        assertEquals("42", JsonSelector.extract("""{"items": [42, 43]}""", "json:.items[0]"))
    }

    fun testValueArtifactExtractsWithJsonPrefixSelector() {
        myFixture.addFileToProject("results/metrics.json", """{"accuracy": 0.924}""")

        val artifact = ArtifactDecl(
            id = "acc", kind = ArtifactKind.VALUE,
            path = "results/metrics.json", selector = "json:.accuracy", format = ".2%"
        )

        val service = FingerprintService(project)

        assertEquals("92.40%", service.extractFormattedValue(artifact))
        assertTrue(service.outputHash(artifact).startsWith("sha256:"))
    }

    fun testJsonSelectorFormat() {
        assertEquals("92.40%", JsonSelector.formatValue("0.924", ".2%"))
        assertEquals("93.85%", JsonSelector.formatValue("0.9385", ".2%"))
        assertEquals("0.924", JsonSelector.formatValue("0.924", ".3f"))
        assertEquals("hello", JsonSelector.formatValue("hello", ".2%"))
    }

    fun testJsonSelectorPrintfFormat() {
        // The format the scaffolded agent skill documents; it used to fall back to 2 decimals.
        assertEquals(String.format("%.4f", 0.92417), JsonSelector.formatValue("0.92417", "%.4f"))
        assertEquals(String.format("%.1f%%", 92.4), JsonSelector.formatValue("92.4", "%.1f%%"))
    }

    fun testExtractFormattedValue() {
        myFixture.addFileToProject("results/metrics.json", """{"accuracy": 0.924}""")

        val artifact = ArtifactDecl(
            id = "acc", kind = ArtifactKind.VALUE,
            path = "results/metrics.json", selector = "$.accuracy", format = ".2%"
        )

        val service = FingerprintService(project)
        val value = service.extractFormattedValue(artifact)

        assertEquals("92.40%", value)
    }
}
