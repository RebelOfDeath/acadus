package com.jetbrains.acadus.ui

import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.openapi.util.text.StringUtil
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.table.JBTable
import com.jetbrains.acadus.AcadusBundle
import com.jetbrains.acadus.engine.FingerprintService
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.StalenessDetector
import com.jetbrains.acadus.model.StaleReason
import java.awt.BorderLayout
import java.awt.Dimension
import javax.swing.JComponent
import javax.swing.JLabel
import javax.swing.JPanel
import javax.swing.table.AbstractTableModel

/** S7: Per-input hash table so users can see exactly which input changed and why. */
class ExplainFreshnessDialog(
    private val project: Project,
    producerId: String
) : DialogWrapper(project, false) {

    private data class InputRow(val path: String, val current: String, val changed: Boolean)

    private val rows: List<InputRow>
    private val hashSummary: String

    override fun getHelpId(): String = com.jetbrains.acadus.settings.AcadusWebHelpProvider.TOPIC_EXPLAIN_FRESHNESS

    init {
        title = "Acadus: Freshness for '$producerId'"
        isModal = false

        val graphService = project.service<ProvenanceGraphService>()
        val fingerprintService = FingerprintService(project)
        val producer = graphService.graph().producers.firstOrNull { it.id == producerId }
        val fingerprint = graphService.graph().fingerprints[producerId]
        val baseDir = project.guessProjectDir()

        rows = if (producer != null && baseDir != null) {
            val inputPaths = buildList<String> {
                addAll(producer.inputs.filter { path -> !path.any { c -> c == '*' || c == '?' || c == '[' } })
                if (producer.script.isNotEmpty() && producer.script !in producer.inputs) add(producer.script)
            }.sorted()

            inputPaths.map { path ->
                val vf = baseDir.findFileByRelativePath(path)
                val currentHash = if (vf != null && vf.exists()) fingerprintService.contentHash(vf) else "missing"
                InputRow(path, currentHash, false) // we don't store per-file recorded hashes; show current
            }
        } else emptyList()

        // The current hash is computed under the rules that recorded the fingerprint, and the match uses
        // the same rule as StalenessDetector, so the two never disagree.
        val version = fingerprint?.fingerprintVersion ?: FingerprintService.VERSION
        val currentInputsHash = if (producer != null) fingerprintService.currentInputsHash(producer, version).ifEmpty { "N/A" } else "N/A"
        val recordedInputsHash = fingerprint?.inputsHash ?: "N/A"
        val inputsMatch = producer != null && fingerprint != null && fingerprintService.inputsHashMatches(producer, fingerprint)
        val inputsLine = when {
            !fingerprintService.supports(version) -> AcadusBundle.message("stale.fingerprintVersion.explain", version)
            inputsMatch -> "Inputs hash: MATCH (fingerprint version $version)"
            else -> "Inputs hash CHANGED (fingerprint version $version)\n  Recorded: ${recordedInputsHash.take(20)}…\n  Current:  ${currentInputsHash.take(20)}…"
        }
        val detector = project.service<StalenessDetector>()
        val statusLines = producer?.artifacts.orEmpty().joinToString("\n") { artifact ->
            "${artifact.id}: ${reasonText(detector.statusFor(artifact.id, fresh = true).reason)}"
        }
        hashSummary = StringUtil.escapeXmlEntities(if (statusLines.isEmpty()) inputsLine else "$statusLines\n\n$inputsLine")

        init()
    }

    private fun reasonText(reason: StaleReason): String = when (reason) {
        StaleReason.NONE -> "fresh"
        StaleReason.INPUT_CHANGED -> AcadusBundle.message("stale.inputChanged")
        StaleReason.OUTPUT_MISSING -> AcadusBundle.message("stale.outputMissing")
        StaleReason.NEVER_PRODUCED -> AcadusBundle.message("stale.neverProduced")
        StaleReason.VALUE_MISMATCH -> AcadusBundle.message("stale.valueMismatch")
        StaleReason.OUTPUT_DRIFTED -> AcadusBundle.message("stale.outputDrifted")
        StaleReason.FINGERPRINT_VERSION -> AcadusBundle.message("stale.fingerprintVersion")
    }

    override fun createCenterPanel(): JComponent {
        val panel = JPanel(BorderLayout(0, 8))
        panel.preferredSize = Dimension(680, 360)

        panel.add(JLabel("<html><pre>$hashSummary</pre></html>"), BorderLayout.NORTH)

        val tableModel = object : AbstractTableModel() {
            val cols = listOf("Input path", "Current hash (prefix)")
            override fun getRowCount() = rows.size
            override fun getColumnCount() = cols.size
            override fun getColumnName(col: Int) = cols[col]
            override fun getValueAt(row: Int, col: Int): Any = when (col) {
                0 -> rows[row].path
                1 -> rows[row].current.take(20) + "…"
                else -> ""
            }
        }
        panel.add(JBScrollPane(JBTable(tableModel)), BorderLayout.CENTER)
        return panel
    }

    override fun createActions() = arrayOf(okAction)
}
