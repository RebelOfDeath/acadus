package com.jetbrains.acadus.ui

import com.jetbrains.acadus.adapters.exp.ConfigurationSummary
import com.jetbrains.acadus.adapters.exp.ExperimentComparison
import com.jetbrains.acadus.adapters.exp.ExperimentEntry
import com.jetbrains.acadus.adapters.exp.ExperimentFormat
import com.jetbrains.acadus.adapters.exp.ExperimentRun
import com.jetbrains.acadus.adapters.exp.MetricStats
import javax.swing.table.AbstractTableModel

/** A number cell that sorts as a number and shows [ExperimentFormat.number]; null sorts last. */
class NumCell(val value: Double?) : Comparable<NumCell> {
    override fun compareTo(other: NumCell): Int = when {
        value == null && other.value == null -> 0
        value == null -> 1
        other.value == null -> -1
        else -> value.compareTo(other.value)
    }
    override fun toString() = ExperimentFormat.number(value)
}

/** `mean ± std` that sorts by the mean. */
class MeanStdCell(val stats: MetricStats?) : Comparable<MeanStdCell> {
    override fun compareTo(other: MeanStdCell): Int = NumCell(stats?.mean).compareTo(NumCell(other.stats?.mean))
    override fun toString() = ExperimentFormat.meanStd(stats)
}

/** The list of experiments: id, producer, idea tested, state, progress, problems. */
class ExperimentListTableModel : AbstractTableModel() {
    var entries: List<ExperimentEntry> = emptyList()
        private set

    fun setEntries(value: List<ExperimentEntry>) { entries = value; fireTableDataChanged() }

    override fun getRowCount() = entries.size
    override fun getColumnCount() = COLUMNS.size
    override fun getColumnName(column: Int) = COLUMNS[column]
    override fun getValueAt(row: Int, column: Int): Any = entries[row]

    /** The text of a cell, as the table shows it (the progress column also draws a bar). */
    fun cellText(row: Int, column: Int): String {
        val e = entries[row]
        return when (column) {
            0 -> e.id
            1 -> e.producer.orEmpty()
            2 -> e.ideaText
            3 -> if (e.valid) e.state.orEmpty() else "invalid"
            4 -> ExperimentFormat.progress(e.counts)
            5 -> if (!e.valid) e.problems.joinToString("; ") else ExperimentFormat.problemText(e.counts)
            else -> ""
        }
    }

    companion object { val COLUMNS = listOf("Experiment", "Producer", "Idea tested", "State", "Progress", "Problems") }
}

/** The planned runs of one experiment: configuration, seed, state, run id, scheduler state and detail, reused. */
class ExperimentRunsTableModel : AbstractTableModel() {
    var runs: List<ExperimentRun> = emptyList()
        private set

    fun setRuns(value: List<ExperimentRun>) { runs = value; fireTableDataChanged() }

    override fun getRowCount() = runs.size
    override fun getColumnCount() = COLUMNS.size
    override fun getColumnName(column: Int) = COLUMNS[column]
    override fun getColumnClass(column: Int): Class<*> = when (column) { 0, 2 -> java.lang.Integer::class.java; else -> String::class.java }
    override fun getValueAt(row: Int, column: Int): Any? {
        val r = runs[row]
        return when (column) {
            0 -> r.index
            1 -> ExperimentFormat.params(r.params).ifEmpty { r.configuration }
            2 -> r.seed?.toInt()
            3 -> r.state
            4 -> r.runId.orEmpty()
            5 -> r.schedulerText ?: r.error.orEmpty()
            6 -> if (r.reused) "reused" else ""
            else -> ""
        }
    }

    companion object { val COLUMNS = listOf("#", "Configuration", "Seed", "State", "Run", "Scheduler", "Reused") }
}

/** One row of the comparison: a configuration and one of its metrics. */
class CompareRow(val configuration: ConfigurationSummary, val metric: String, val stats: MetricStats?)

/**
 * The comparison, one row per configuration and metric: mean ± std, n, min, max, the finished
 * runs over the planned, and the failed, cancelled, and lost counts. A configuration with no
 * metric (nothing finished produced one) still gets a row, so its failures show.
 */
class ExperimentCompareTableModel : AbstractTableModel() {
    var rows: List<CompareRow> = emptyList()
        private set

    fun setComparison(c: ExperimentComparison?) {
        rows = c?.configurations.orEmpty().flatMap { cfg ->
            val metrics = if (cfg.metrics.isEmpty()) c!!.metrics.ifEmpty { listOf("") } else cfg.metrics.keys.toList()
            metrics.map { CompareRow(cfg, it, cfg.metrics[it]) }
        }
        fireTableDataChanged()
    }

    override fun getRowCount() = rows.size
    override fun getColumnCount() = COLUMNS.size
    override fun getColumnName(column: Int) = COLUMNS[column]
    override fun getColumnClass(column: Int): Class<*> = when (column) {
        2 -> MeanStdCell::class.java
        3 -> java.lang.Integer::class.java
        4, 5 -> NumCell::class.java
        6 -> java.lang.Integer::class.java
        else -> String::class.java
    }

    override fun getValueAt(row: Int, column: Int): Any {
        val r = rows[row]
        return when (column) {
            0 -> r.configuration.key.ifEmpty { r.configuration.id }
            1 -> r.metric
            2 -> MeanStdCell(r.stats)
            3 -> r.stats?.n ?: 0
            4 -> NumCell(r.stats?.min)
            5 -> NumCell(r.stats?.max)
            6 -> r.configuration.runs.finished
            7 -> ExperimentFormat.problemText(r.configuration.runs)
            else -> ""
        }
    }

    companion object { val COLUMNS = listOf("Configuration", "Metric", "Mean ± std", "n", "Min", "Max", "Finished", "Problems") }
}
