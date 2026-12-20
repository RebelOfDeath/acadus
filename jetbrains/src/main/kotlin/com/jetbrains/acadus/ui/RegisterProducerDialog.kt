package com.jetbrains.acadus.ui

import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.dsl.builder.*
import com.intellij.ui.table.JBTable
import com.jetbrains.acadus.engine.ArtifactCandidate
import com.jetbrains.acadus.model.ArtifactDecl
import com.jetbrains.acadus.model.ArtifactKind
import java.awt.Dimension
import javax.swing.JComponent
import javax.swing.table.AbstractTableModel

/**
 * Dialog showing detected artifact candidates for a Python script (A2).
 * The user checks the ones to include, edits ids/kinds, and clicks OK.
 */
class RegisterProducerDialog(
    project: Project,
    scriptPath: String,
    candidates: List<ArtifactCandidate>
) : DialogWrapper(project, true) {

    var producerId: String = scriptPath.substringAfterLast('/').removeSuffix(".py")

    private val rows: MutableList<Row> = candidates.map { c ->
        Row(selected = true, id = c.suggestedId, kind = c.kind, path = c.path, selector = "", format = "")
    }.toMutableList()

    data class Row(
        var selected: Boolean,
        var id: String,
        var kind: ArtifactKind,
        var path: String,
        var selector: String,
        var format: String
    )

    private val tableModel = object : AbstractTableModel() {
        val cols = listOf("Include", "Artifact id", "Kind", "Path", "Selector", "Format")
        override fun getRowCount() = rows.size
        override fun getColumnCount() = cols.size
        override fun getColumnName(col: Int) = cols[col]
        override fun getColumnClass(col: Int) = if (col == 0) Boolean::class.java else String::class.java
        override fun isCellEditable(row: Int, col: Int) = true
        override fun getValueAt(row: Int, col: Int): Any = when (col) {
            0 -> rows[row].selected
            1 -> rows[row].id
            2 -> rows[row].kind.name.lowercase()
            3 -> rows[row].path
            4 -> rows[row].selector
            5 -> rows[row].format
            else -> ""
        }
        override fun setValueAt(value: Any?, row: Int, col: Int) {
            when (col) {
                0 -> rows[row].selected = value as Boolean
                1 -> rows[row].id = value as String
                2 -> rows[row].kind = if (value.toString().equals("figure", ignoreCase = true)) ArtifactKind.FIGURE else ArtifactKind.VALUE
                3 -> rows[row].path = value as String
                4 -> rows[row].selector = value as String
                5 -> rows[row].format = value as String
            }
            fireTableCellUpdated(row, col)
        }
    }

    override fun getHelpId(): String = com.jetbrains.acadus.settings.AcadusWebHelpProvider.TOPIC_REGISTER_PRODUCER

    init {
        title = "Acadus: Register Script as Producer"
        init()
    }

    override fun createCenterPanel(): JComponent {
        val table = JBTable(tableModel)
        table.preferredScrollableViewportSize = Dimension(700, 200)

        return panel {
            row("Producer id") { textField().bindText(::producerId) }
            row { cell(JBScrollPane(table)).align(AlignX.FILL) }
            row { comment("Check the artifacts to declare. Edit ids, selectors, and formats inline.") }
        }.also { it.preferredSize = Dimension(720, 300) }
    }

    fun selectedArtifacts(): List<ArtifactDecl> = rows
        .filter { it.selected }
        .map { r ->
            ArtifactDecl(
                id = r.id.trim(),
                kind = r.kind,
                path = r.path.trim(),
                selector = r.selector.trim().ifBlank { null },
                format = r.format.trim().ifBlank { null }
            )
        }
}
