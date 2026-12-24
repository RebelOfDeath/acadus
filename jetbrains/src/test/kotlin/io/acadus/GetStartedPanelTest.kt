package io.acadus

import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.components.service
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import io.acadus.engine.ProvenanceGraphService
import io.acadus.ui.GetStartedPanel
import javax.swing.JLabel

class GetStartedPanelTest : BasePlatformTestCase() {

    /** Every step's action begins with `e.project ?: return`; an empty context made them all no-ops. */
    fun testStepLinksRunActionsWithTheProject() {
        val panel = GetStartedPanel(project, testRootDisposable)

        val context = panel.actionDataContext(JLabel())

        assertSame(project, CommonDataKeys.PROJECT.getData(context))
    }

    /** Register as Producer only runs with a .py file in its context, so the link supplies the one the user picked. */
    fun testChosenScriptIsPassedToTheAction() {
        val script = myFixture.addFileToProject("scripts/train.py", "print('x')").virtualFile

        val context = GetStartedPanel(project, testRootDisposable).actionDataContext(JLabel(), script)

        assertSame(script, CommonDataKeys.VIRTUAL_FILE.getData(context))
    }

    /** A done step offered its action again ("1. Initialize the project Initialize..." next to its check). */
    fun testDoneStepsHideTheirLinks() {
        writeManifestOnDisk()
        val panel = GetStartedPanel(project, testRootDisposable)
        panel.refresh()
        com.intellij.testFramework.PlatformTestUtil.dispatchAllEventsInIdeEventQueue()

        val shown = panel.shownLinks()
        assertFalse(shown.toString(), "Initialize…" in shown)
        // The light test project is shared between tests, so its graph may hold producers of another one.
        val registered = project.service<ProvenanceGraphService>().graph().producers.isNotEmpty()
        assertEquals(shown.toString(), !registered, "Register…" in shown)
        // The knowledge base is a feature of its own, not a step to the first tracked number.
        assertFalse(shown.toString(), "Set up…" in shown)
    }

    /** Someone who never rewrites a sentence or compiles in the IDE still finishes the list. */
    fun testRewritesAndCompilingAreOptional() {
        assertEquals(
            listOf("Approve a rewrite (optional)", "Compile the PDF (optional)"),
            GetStartedPanel(project, testRootDisposable).optionalSteps()
        )
    }

    /** The checks read the disk at the project's base path, which a light test project does not write to. */
    private fun writeManifestOnDisk() {
        val dir = java.io.File(project.basePath!!, ".acadus").apply { mkdirs() }
        java.io.File(dir, "manifest.yaml").writeText("version: 1\nproducers: []\n")
        com.intellij.openapi.util.Disposer.register(testRootDisposable) { dir.deleteRecursively() }
    }
}
