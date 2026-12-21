package io.acadus.ui

import com.intellij.testFramework.PlatformTestUtil
import io.acadus.adapters.exp.ExperimentFixtures
import io.acadus.adapters.exp.FakeExpTestCase
import io.acadus.settings.AcadusRunnerSettings
import io.acadus.settings.RunnerKind
import java.awt.Container
import javax.swing.JTable

/** The tab itself: the note under the built-in runner, and the list loaded from acadus-exp otherwise. */
class ExperimentsPanelTest : FakeExpTestCase() {

    private fun tables(c: Container): List<JTable> = c.components.flatMap { child ->
        (if (child is JTable) listOf(child) else emptyList()) + (if (child is Container) tables(child) else emptyList())
    }

    private fun waitFor(condition: () -> Boolean) {
        val end = System.currentTimeMillis() + 10_000
        while (!condition() && System.currentTimeMillis() < end) { PlatformTestUtil.dispatchAllEventsInIdeEventQueue(); Thread.sleep(50) }
    }

    fun testUnderTheBuiltInRunnerTheTabShowsANoteAndAsksNothingOfAcadusExp() {
        AcadusRunnerSettings.getInstance(project).state.runner = RunnerKind.BUILT_IN
        val panel = ExperimentsPanel(project, testRootDisposable)

        assertTrue(panel.getComponent(0).isVisible)
        assertFalse(panel.getComponent(1).isVisible)
        Thread.sleep(200)
        assertEquals(0, fake.calls().size)
    }

    fun testWithAcadusExpTheListIsLoadedAndTheFirstExperimentIsSelected() {
        fake.experiment("sweep", ExperimentFixtures.complete())
        val panel = ExperimentsPanel(project, testRootDisposable)

        assertTrue(panel.getComponent(1).isVisible)
        val list = tables(panel).first()
        waitFor { list.rowCount == 1 && tables(panel)[1].rowCount == 4 }

        assertEquals(1, list.rowCount)
        assertEquals("sweep", list.getValueAt(0, 0).let { (it as io.acadus.adapters.exp.ExperimentEntry).id })
        assertEquals("the run table has the four planned runs", 4, tables(panel)[1].rowCount)
        assertEquals("the comparison has a row per configuration and metric", 2, tables(panel)[2].rowCount)
    }

    /** The error used to be one line in the empty list, cut off at both edges, under a disabled toolbar. */
    fun testAMissingAcadusExpShowsWhatToDoInsteadOfTheList() {
        AcadusRunnerSettings.getInstance(project).state.acadusExpExecutablePath = java.io.File(fake.dir, "gone").path
        val panel = ExperimentsPanel(project, testRootDisposable)

        waitFor { panel.getComponent(2).isVisible }

        assertTrue("the missing-runner card is shown", panel.getComponent(2).isVisible)
        assertFalse("the list and its toolbar are not", panel.getComponent(1).isVisible)
        val texts = com.intellij.util.ui.UIUtil.uiTraverser(panel.getComponent(2)).filter(javax.swing.AbstractButton::class.java).map { it.text }.toList()
        assertTrue(texts.toString(), "Install acadus-exp" in texts)
    }
}
