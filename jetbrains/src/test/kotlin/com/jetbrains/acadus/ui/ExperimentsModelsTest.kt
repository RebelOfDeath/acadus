package com.jetbrains.acadus.ui

import com.jetbrains.acadus.adapters.exp.ExperimentComparison
import com.jetbrains.acadus.adapters.exp.ExperimentEntry
import com.jetbrains.acadus.adapters.exp.ExperimentFixtures
import com.jetbrains.acadus.adapters.exp.ExperimentFormat
import com.jetbrains.acadus.adapters.exp.ExperimentStatus
import junit.framework.TestCase
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject

/** What the Experiments tab shows: list, run table, comparison, and how numbers print. */
class ExperimentsModelsTest : TestCase() {

    private fun obj(text: String) = Json.parseToJsonElement(text).jsonObject
    private fun scenario(text: String) = obj(text)

    private fun status(json: String) = ExperimentStatus.of(scenario(json)["statuses"]!!.let { (it as kotlinx.serialization.json.JsonArray)[0].jsonObject })

    fun testTheListShowsIdProducerIdeaStateProgressAndProblems() {
        val running = obj("""{"id": "sweep", "valid": true, "problems": [], "producer": "train", "tests": ${ExperimentFixtures.TESTS}, "state": "running", "planned": 4,
            "counts": {"planned": 4, "pending": 1, "queued": 0, "running": 1, "finished": 1, "failed": 1, "cancelled": 0, "lost": 0}}""")
        val broken = obj("""{"id": "broken", "valid": false, "problems": [{"severity": "error", "message": "unknown field 'seeds2'"}]}""")
        val model = ExperimentListTableModel()

        model.setEntries(listOf(ExperimentEntry.of(running)!!, ExperimentEntry.of(broken)!!))

        assertEquals(listOf("sweep", "train", "${ExperimentFixtures.IDEA}@2", "running", "2/4", "1 failed"), (0..5).map { model.cellText(0, it) })
        assertEquals(listOf("broken", "", "", "invalid", "", "unknown field 'seeds2'"), (0..5).map { model.cellText(1, it) })
        assertEquals(ExperimentListTableModel.COLUMNS.size, model.columnCount)
    }

    fun testTheRunTableHasConfigurationSeedStateRunSchedulerAndReused() {
        val s = status(ExperimentFixtures.slurm())
        val model = ExperimentRunsTableModel()

        model.setRuns(s.runs)

        assertEquals(2, model.rowCount)
        assertEquals(listOf(0, "depth=2, lr=0.1", 0, "running", "train-a0", "RUNNING", ""), (0..6).map { model.getValueAt(0, it) })
        assertEquals(listOf(1, "depth=2, lr=0.1", 1, "queued", "train-a1", "PENDING (Priority)", ""), (0..6).map { model.getValueAt(1, it) })
    }

    fun testAPlannedRunWithNoRunYetAndAFailedStartShowTheirError() {
        val s = status(ExperimentFixtures.incompleteWithFailures())
        val model = ExperimentRunsTableModel().also { it.setRuns(s.runs) }

        assertEquals("", model.getValueAt(3, 4))
        assertEquals("cancelled", model.getValueAt(3, 3))
        assertEquals("cancelled before it started", model.getValueAt(3, 5))
    }

    fun testTheComparisonHasOneRowPerConfigurationAndMetricWithMeanStdAndNullStdForOneRun() {
        val c = ExperimentComparison.of(obj(ExperimentFixtures.compare))
        val model = ExperimentCompareTableModel().also { it.setComparison(c) }

        assertEquals(2, model.rowCount)
        assertEquals("depth=2,lr=0.1", model.getValueAt(0, 0))
        assertEquals("acc", model.getValueAt(0, 1))
        assertEquals("0.615 ± 0.007071", model.getValueAt(0, 2).toString())
        assertEquals(2, model.getValueAt(0, 3))
        assertEquals("0.61", model.getValueAt(0, 4).toString())
        assertEquals("0.62", model.getValueAt(0, 5).toString())
        assertEquals("", model.getValueAt(0, 7))
        // n = 1: the standard deviation is null, so the cell is the mean alone.
        assertEquals("0.715", model.getValueAt(1, 2).toString())
        assertEquals(1, model.getValueAt(1, 3))
        assertEquals("1 failed", model.getValueAt(1, 7))
    }

    fun testComparisonCellsSortByNumber() {
        val c = ExperimentComparison.of(obj(ExperimentFixtures.compare))
        val model = ExperimentCompareTableModel().also { it.setComparison(c) }

        val cells = (0 until model.rowCount).map { model.getValueAt(it, 2) as MeanStdCell }
        assertTrue(cells[0] < cells[1])
        assertTrue(NumCell(null) > NumCell(1.0))
        assertTrue(NumCell(2.0) > NumCell(10.0 / 6))
        assertEquals(MeanStdCell::class.java, model.getColumnClass(2))
    }

    fun testAConfigurationWithNoFinishedRunStillGetsARowSoItsFailuresShow() {
        val c = ExperimentComparison.of(obj(ExperimentFixtures.compareNothingFinished))
        val model = ExperimentCompareTableModel().also { it.setComparison(c) }

        assertEquals(1, model.rowCount)
        assertEquals("", model.getValueAt(0, 2).toString())
        assertEquals(0, model.getValueAt(0, 3))
        assertEquals("2 failed", model.getValueAt(0, 7))
        assertTrue(c.hasNoValues)
    }

    fun testNumbersPrintToFourSignificantDigits() {
        assertEquals("0.615", ExperimentFormat.number(0.615))
        assertEquals("0.007071", ExperimentFormat.number(0.0070710678))
        assertEquals("12", ExperimentFormat.number(12.0))
        assertEquals("0", ExperimentFormat.number(0.0))
        assertEquals("", ExperimentFormat.number(null))
        assertEquals("", ExperimentFormat.number(Double.NaN))
        assertEquals("1235000", ExperimentFormat.number(1234567.0))
        assertEquals("1.235E-7", ExperimentFormat.number(0.0000001234567))
    }

    fun testTheSummaryLineSaysStateProgressDriverAndWhyItStopped() {
        val running = status(ExperimentFixtures.slurm())
        assertEquals("running: 0/2 runs ended, 2 in progress, driver alive (pid 4242), target local", ExperimentsPanel.summaryLine(running, null, null))
        val failed = status(ExperimentFixtures.incompleteWithFailures())
        assertEquals("incomplete: 4/4 runs ended, 1 failed, 1 cancelled, stopped: cancelled, target local", ExperimentsPanel.summaryLine(failed, null, null))
        assertEquals("acadus-exp is not installed", ExperimentsPanel.summaryLine(null, "acadus-exp is not installed", null))
    }
}
