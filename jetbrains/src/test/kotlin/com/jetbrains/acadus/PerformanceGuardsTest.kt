package com.jetbrains.acadus

import com.intellij.openapi.application.WriteAction
import com.intellij.openapi.components.service
import com.intellij.testFramework.PsiTestUtil
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.engine.AcadusProjectDetector
import com.jetbrains.acadus.engine.FingerprintService
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.latex.TexFiles

/** The caches and gates that keep Acadus's background work small give the same answers as before. */
class PerformanceGuardsTest : BasePlatformTestCase() {

    private fun manifest(inputs: String) = myFixture.addFileToProject(".acadus/manifest.yaml", """
        version: 1
        producers:
          - id: train
            script: scripts/train.py
            inputs: $inputs
            artifacts:
              - id: fig
                kind: figure
                path: figures/fig.png
    """.trimIndent())

    fun testInputsHashesInsideAPassEqualTheHashesOutsideIt() {
        manifest("[\"data/*.csv\", scripts/train.py]")
        myFixture.addFileToProject("scripts/train.py", "print(1)")
        myFixture.addFileToProject("data/a.csv", "x\n1")
        myFixture.addFileToProject("data/b.csv", "x\n2")
        myFixture.addFileToProject(".venv/lib/m.py", "x=1")
        val graph = project.service<ProvenanceGraphService>().also { it.rebuild() }
        val producer = graph.graph().producers.single()
        val fingerprints = FingerprintService(project)

        val v1 = fingerprints.inputsHashV1(producer)
        val v2 = fingerprints.inputsHash(producer)
        val legacy = fingerprints.legacyInputsHash(producer)
        val inPass = fingerprints.inPass {
            Triple(fingerprints.inputsHashV1(producer), fingerprints.inputsHash(producer), fingerprints.legacyInputsHash(producer))
        }
        assertEquals(Triple(v1, v2, legacy), inPass)
    }

    fun testAPassSeesAFileAddedAfterThePreviousPass() {
        manifest("[\"data/*.csv\"]")
        myFixture.addFileToProject("data/a.csv", "x\n1")
        val graph = project.service<ProvenanceGraphService>().also { it.rebuild() }
        val producer = graph.graph().producers.single()
        val fingerprints = FingerprintService(project)
        val before = fingerprints.inPass { fingerprints.inputsHashV1(producer) }
        myFixture.addFileToProject("data/b.csv", "x\n2")
        assertFalse(before == fingerprints.inPass { fingerprints.inputsHashV1(producer) })
    }

    fun testTexFilesFollowsCreatedFilesAndSkipsVirtualenvsAndExcludedFolders() {
        myFixture.addFileToProject("paper/main.tex", "\\documentclass{article}")
        myFixture.addFileToProject("venv/pyvenv.cfg", "home = /usr/bin")
        myFixture.addFileToProject("venv/lib/site/doc.tex", "\\documentclass{article}")
        val excluded = myFixture.addFileToProject("build/out.tex", "\\documentclass{article}").virtualFile.parent
        PsiTestUtil.addExcludedRoot(module, excluded)

        val texFiles = TexFiles.getInstance(project)
        assertEquals(listOf("main.tex"), texFiles.all().map { it.name })

        myFixture.addFileToProject("paper/intro.tex", "Hello")
        assertEquals(setOf("main.tex", "intro.tex"), texFiles.all().map { it.name }.toSet())

        val intro = myFixture.findFileInTempDir("paper/intro.tex")!!
        WriteAction.run<Exception> { intro.delete(this) }
        assertEquals(listOf("main.tex"), texFiles.all().map { it.name })
    }

    fun testAChangedOutputAffectsItsProducer() {
        manifest("[scripts/train.py]")
        val graph = project.service<ProvenanceGraphService>().also { it.rebuild() }
        assertEquals(setOf("train"), graph.affectedBy("figures/fig.png"))
        assertEquals(setOf("train"), graph.affectedBy("scripts/train.py"))
        assertEquals(emptySet<String>(), graph.affectedBy("notes/todo.md"))
    }

    fun testOnlyAManifestMakesAProjectOneToTrack() {
        myFixture.addFileToProject(".acadus/graph.json", "{}")
        assertFalse(AcadusProjectDetector.hasManifest(project))
        manifest("[]")
        assertTrue(AcadusProjectDetector.hasManifest(project))
    }
}
