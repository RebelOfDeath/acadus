package com.jetbrains.acadus

import com.intellij.openapi.application.WriteAction
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.EmptyProgressIndicator
import com.intellij.openapi.project.guessProjectDir
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.intellij.testFramework.replaceService
import com.jetbrains.acadus.adapters.ExecutionService
import com.jetbrains.acadus.adapters.VcsProvenanceService
import com.jetbrains.acadus.engine.FingerprintService
import com.jetbrains.acadus.engine.PropagationService
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.latex.LaTeXFigureResolver
import com.jetbrains.acadus.model.*

class VectorFigureTest : BasePlatformTestCase() {

    override fun setUp() {
        super.setUp()
        project.basePath?.let { java.io.File(it, ".acadus/graph.json").delete() }
    }

    fun testPdfFigureHashing() {
        myFixture.addFileToProject("figures/loss.pdf", "%PDF-1.4 fake pdf content v1")

        val artifact = ArtifactDecl("fig_loss", ArtifactKind.FIGURE, "figures/loss.pdf")
        val service = FingerprintService(project)
        val hash1 = service.outputHash(artifact)

        assertTrue(hash1.startsWith("sha256:"))

        WriteAction.runAndWait<Exception> {
            myFixture.findFileInTempDir("figures/loss.pdf")!!
                .setBinaryContent("%PDF-1.4 fake pdf content v2".toByteArray())
        }
        service.invalidateCache()

        val hash2 = service.outputHash(artifact)
        assertNotSame("PDF hash should change when content changes", hash1, hash2)
    }

    fun testEpsFigureHashing() {
        myFixture.addFileToProject("figures/plot.eps", "%!PS-Adobe-3.0 EPSF-3.0 v1")

        val artifact = ArtifactDecl("fig_plot", ArtifactKind.FIGURE, "figures/plot.eps")
        val service = FingerprintService(project)
        val hash = service.outputHash(artifact)

        assertTrue(hash.startsWith("sha256:"))
        assertTrue(hash.length > 10)
    }

    fun testPgfFigureHashing() {
        myFixture.addFileToProject("figures/diagram.pgf",
            "\\begin{pgfpicture}\\pgfpathmoveto{\\pgfpoint{0cm}{0cm}}\\end{pgfpicture}")

        val artifact = ArtifactDecl("fig_diagram", ArtifactKind.FIGURE, "figures/diagram.pgf")
        val service = FingerprintService(project)
        val hash = service.outputHash(artifact)

        assertTrue(hash.startsWith("sha256:"))
    }

    fun testVectorFigureStaleness() {
        myFixture.addFileToProject(".acadus/manifest.yaml", """
            version: 1
            producers:
              - id: train
                script: scripts/train.py
                inputs: [scripts/train.py]
                artifacts:
                  - id: fig_loss
                    kind: figure
                    path: figures/loss.pdf
        """.trimIndent())
        myFixture.addFileToProject("scripts/train.py", "v1")
        myFixture.addFileToProject("figures/loss.pdf", "%PDF-1.4 content")

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        val fingerprintService = FingerprintService(project)
        val producer = graphService.graph().producers.first()
        graphService.updateFingerprint("train", Fingerprint(
            producerId = "train",
            inputsHash = fingerprintService.inputsHash(producer), fingerprintVersion = FingerprintService.VERSION,
            outputsHash = mapOf("fig_loss" to fingerprintService.outputHash(producer.artifacts[0])),
            producedAtCommit = "abc",
            producedAtIso = "2026-01-01T00:00:00Z"
        ))

        val detector = project.service<com.jetbrains.acadus.engine.StalenessDetector>()
        assertEquals(StaleReason.NONE, detector.statusFor("fig_loss").reason)

        WriteAction.runAndWait<Exception> {
            myFixture.findFileInTempDir("scripts/train.py")!!
                .setBinaryContent("v2".toByteArray())
        }

        assertEquals(StaleReason.INPUT_CHANGED, detector.statusFor("fig_loss").reason)
    }

    fun testVectorFigurePropagation() {
        myFixture.addFileToProject(".acadus/manifest.yaml", """
            version: 1
            producers:
              - id: train
                script: scripts/train.py
                inputs: [scripts/train.py]
                artifacts:
                  - id: fig_loss
                    kind: figure
                    path: figures/loss.pdf
        """.trimIndent())
        myFixture.addFileToProject("scripts/train.py", "v1")
        myFixture.addFileToProject("figures/loss.pdf", "%PDF-1.4 old")
        myFixture.addFileToProject("paper/main.tex", """
            % acadus:figure id=fig_loss
            \includegraphics{figures/loss.pdf}
        """.trimIndent())

        val fakeExec = object : ExecutionService(project) {
            override fun runScript(producer: com.jetbrains.acadus.model.Producer, indicator: com.intellij.openapi.progress.ProgressIndicator): ExecutionResult {
                WriteAction.runAndWait<Exception> {
                    project.guessProjectDir()!!
                        .findFileByRelativePath("figures/loss.pdf")!!
                        .setBinaryContent("%PDF-1.4 new regenerated".toByteArray())
                }
                return ExecutionResult(0, "", "", 50)
            }
        }
        val fakeVcs = object : VcsProvenanceService(project) {
            override fun currentCommit(): String? = "def456"
            override fun isDirty(): Boolean = false
        }
        project.replaceService(ExecutionService::class.java, fakeExec, testRootDisposable)
        project.replaceService(VcsProvenanceService::class.java, fakeVcs, testRootDisposable)

        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        val propagation = project.service<PropagationService>()
        val result = propagation.regenerateProducer("train", EmptyProgressIndicator())

        assertEquals(0, result.executed.exitCode)
        assertEquals(1, result.updatedArtifacts.size)

        val figUpdate = result.updatedArtifacts[0]
        assertEquals("fig_loss", figUpdate.artifactId)
        assertTrue("Figure should be marked changed", figUpdate.changed)

        val fp = graphService.graph().fingerprints["train"]
        assertNotNull(fp)
        assertEquals("def456", fp!!.producedAtCommit)
    }

    fun testExtensionlessIncludegraphicsBinding() {
        val parser = com.jetbrains.acadus.engine.latex.LaTeXBindingParser(project)
        val content = """
            % acadus:figure id=fig_loss
            \includegraphics{figures/loss}
        """.trimIndent()

        val result = parser.parseContent(content, "paper/main.tex")

        assertEquals(1, result.bindings.size)
        assertEquals("fig_loss", result.bindings[0].artifactId)
    }

    fun testFigureResolverSearchOrder() {
        myFixture.addFileToProject("figures/loss.pdf", "pdf content")
        myFixture.addFileToProject("figures/loss.png", "png content")

        val baseDir = project.guessProjectDir()!!
        val resolved = LaTeXFigureResolver.resolveGraphicsPath(baseDir, "figures/loss")

        assertNotNull("Should resolve extension-less path", resolved)
        assertEquals("Should prefer PDF over PNG", "loss.pdf", resolved!!.name)
    }

    fun testFigureResolverDirectPath() {
        myFixture.addFileToProject("figures/loss.eps", "eps content")

        val baseDir = project.guessProjectDir()!!
        val resolved = LaTeXFigureResolver.resolveGraphicsPath(baseDir, "figures/loss.eps")

        assertNotNull(resolved)
        assertEquals("loss.eps", resolved!!.name)
    }

    fun testFigureResolverMissing() {
        val baseDir = project.guessProjectDir()!!
        val resolved = LaTeXFigureResolver.resolveGraphicsPath(baseDir, "figures/nonexistent")

        assertNull("Should return null for missing file", resolved)
    }

    fun testSupportedExtensions() {
        assertTrue(LaTeXFigureResolver.isSupportedFigureExtension("loss.pdf"))
        assertTrue(LaTeXFigureResolver.isSupportedFigureExtension("diagram.pgf"))
        assertTrue(LaTeXFigureResolver.isSupportedFigureExtension("plot.eps"))
        assertTrue(LaTeXFigureResolver.isSupportedFigureExtension("chart.svg"))
        assertTrue(LaTeXFigureResolver.isSupportedFigureExtension("img.png"))
        assertFalse(LaTeXFigureResolver.isSupportedFigureExtension("doc.txt"))
    }

    fun testVectorVsRaster() {
        assertTrue(LaTeXFigureResolver.isVectorFormat("loss.pdf"))
        assertTrue(LaTeXFigureResolver.isVectorFormat("diagram.pgf"))
        assertTrue(LaTeXFigureResolver.isVectorFormat("plot.eps"))
        assertFalse(LaTeXFigureResolver.isVectorFormat("img.png"))

        assertTrue(LaTeXFigureResolver.isRasterFormat("img.png"))
        assertTrue(LaTeXFigureResolver.isRasterFormat("photo.jpg"))
        assertFalse(LaTeXFigureResolver.isRasterFormat("loss.pdf"))
    }
}
