package io.acadus.ui

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.intellij.util.ui.UIUtil
import io.acadus.engine.setup.SetupCatalogue
import io.acadus.engine.setup.SetupFact
import java.awt.Component
import javax.swing.AbstractButton
import javax.swing.JLabel

class OverviewPanelTest : BasePlatformTestCase() {

    private fun texts(root: Component): List<String> =
        UIUtil.uiTraverser(root).toList().mapNotNull {
            when (it) {
                is JLabel -> it.text
                is AbstractButton -> it.text
                else -> null
            }
        }.filter { it.isNotBlank() }

    private fun facts(vararg facts: SetupFact) =
        OverviewPanel.Facts(stale = 0, pdfCurrent = null, kb = null, features = SetupCatalogue.instance.status(facts.toSet()))

    private fun shown(facts: OverviewPanel.Facts): List<String> =
        texts(OverviewPanel(project, testRootDisposable).apply { refresh(facts) })

    fun testWithoutAProjectItAsksOneQuestionAndListsTheRest() {
        val shown = shown(facts())
        assertTrue(shown.toString(), "What do you want to do?" in shown)
        for (job in SetupCatalogue.instance.features.filter { it.isJob }) assertTrue(job.title, job.title in shown)
        assertTrue(shown.toString(), "Also available" in shown)
        assertTrue(shown.toString(), "Needs a .tex file" in shown)
        assertFalse(shown.toString(), "Regenerate stale" in shown)
    }

    /** Linking a knowledge base creates `.acadus/acadus.conf`, which does not make the project an Acadus project. */
    fun testAnAcadusFolderWithoutAManifestStillAsksAndShowsTheKnowledgeBase() {
        val dir = java.io.File(project.basePath!!, ".acadus").apply { mkdirs() }
        com.intellij.openapi.util.Disposer.register(testRootDisposable) { dir.deleteRecursively() }
        val shown = shown(facts(SetupFact.KNOWLEDGE_BASE))
        assertTrue(shown.toString(), "What do you want to do?" in shown)
        assertTrue(shown.toString(), "In use" in shown)
        assertTrue(shown.toString(), "Knowledge base" in shown)
        assertFalse(shown.toString(), "Ask my papers" in shown)
    }

    fun testAProjectShowsWhatIsInUseAndEveryOtherFeatureOnce() {
        writeManifestOnDisk()
        val shown = shown(facts(SetupFact.PROJECT, SetupFact.TRACKED_MANUSCRIPT))
        assertFalse(shown.toString(), "What do you want to do?" in shown)
        assertTrue(shown.toString(), "Register producer…" in shown)
        assertEquals(1, shown.count { it == "Sync with Overleaf" })
        assertEquals(1, shown.count { it == "Ask my papers" })
        // The long descriptions are tooltips, not text on the page.
        assertFalse(shown.toString(), shown.any { it.startsWith("Declare which script produces") })
    }

    fun testAProjectForExperimentsSaysNothingAboutAManuscript() {
        writeManifestOnDisk()
        val shown = shown(facts(SetupFact.PROJECT, SetupFact.EXPERIMENTS))
        assertFalse(shown.toString(), "No results declared yet" in shown)
        assertFalse(shown.toString(), "Track results" in shown)
        assertTrue(shown.toString(), "Keep the numbers in my paper current" in shown)
    }

    /** The checks read the disk at the project's base path, which a light test project does not write to. */
    private fun writeManifestOnDisk() {
        val dir = java.io.File(project.basePath!!, ".acadus").apply { mkdirs() }
        java.io.File(dir, "manifest.yaml").writeText("version: 1\nproducers: []\n")
        com.intellij.openapi.util.Disposer.register(testRootDisposable) { dir.deleteRecursively() }
    }
}
