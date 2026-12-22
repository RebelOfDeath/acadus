package io.acadus.ui

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.intellij.util.ui.UIUtil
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

    /** Before initialization the Overview offered Register producer and Regenerate, which cannot work yet. */
    fun testNotSetUpShowsInitializeOnly() {
        val shown = texts(OverviewPanel(project, testRootDisposable))
        assertTrue(shown.toString(), shown.any { it.startsWith("Initialize Research Project") })
        assertFalse(shown.toString(), shown.any { it.startsWith("Register producer") })
        assertFalse(shown.toString(), shown.any { it == "Regenerate stale" })
    }

    /** Linking a knowledge base creates `.acadus/acadus.conf`, which does not make the project an Acadus project. */
    fun testAnAcadusFolderWithoutAManifestStillOffersInitializeAndTheKnowledgeBase() {
        val dir = java.io.File(project.basePath!!, ".acadus").apply { mkdirs() }
        com.intellij.openapi.util.Disposer.register(testRootDisposable) { dir.deleteRecursively() }
        val shown = texts(OverviewPanel(project, testRootDisposable))
        assertTrue(shown.toString(), shown.any { it.startsWith("Initialize Research Project") })
        assertTrue(shown.toString(), shown.any { it.startsWith("Set up or open a knowledge base") })
    }

    fun testFeaturesAreOneLineEachWithAState() {
        writeManifestOnDisk()
        val shown = texts(OverviewPanel(project, testRootDisposable))
        assertTrue(shown.toString(), "Features" in shown)
        // The light project is shared between tests (one may have connected Overleaf); the knowledge base
        // state is not known yet when the panel is first built.
        assertTrue(shown.toString(), "Not set up" in shown)
        assertTrue(shown.toString(), "Register producer…" in shown)
        // The long descriptions are tooltips now, not text on the page.
        assertFalse(shown.toString(), shown.any { it.startsWith("Declare which script produces") })
    }

    /** The checks read the disk at the project's base path, which a light test project does not write to. */
    private fun writeManifestOnDisk() {
        val dir = java.io.File(project.basePath!!, ".acadus").apply { mkdirs() }
        java.io.File(dir, "manifest.yaml").writeText("version: 1\nproducers: []\n")
        com.intellij.openapi.util.Disposer.register(testRootDisposable) { dir.deleteRecursively() }
    }
}
