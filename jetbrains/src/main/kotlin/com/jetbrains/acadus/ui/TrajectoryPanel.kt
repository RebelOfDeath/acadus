package com.jetbrains.acadus.ui

import com.intellij.icons.AllIcons
import com.intellij.openapi.project.Project
import com.intellij.ui.ColoredTableCellRenderer
import com.intellij.ui.SimpleTextAttributes
import com.intellij.ui.components.ActionLink
import com.intellij.ui.components.JBCheckBox
import com.intellij.ui.components.JBLabel
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.table.JBTable
import com.intellij.util.ui.JBUI
import com.intellij.util.ui.UIUtil
import com.jetbrains.acadus.trajectory.EventKind
import com.jetbrains.acadus.trajectory.NavTarget
import com.jetbrains.acadus.trajectory.Side
import com.jetbrains.acadus.trajectory.Trajectory
import com.jetbrains.acadus.trajectory.TrajectoryEvent
import java.awt.BorderLayout
import java.awt.FlowLayout
import java.awt.event.KeyAdapter
import java.awt.event.KeyEvent
import java.awt.event.MouseAdapter
import java.awt.event.MouseEvent
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import javax.swing.JComboBox
import javax.swing.JMenuItem
import javax.swing.JPanel
import javax.swing.JPopupMenu
import javax.swing.JTable
import javax.swing.table.AbstractTableModel

/** The rows of the timeline for one filter state. */
class TrajectoryTableModel(var rows: List<TrajectoryEvent> = emptyList()) : AbstractTableModel() {
    private val columns = listOf("When", "Kind", "Version", "Seen in", "What")
    private val format = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm").withZone(ZoneId.systemDefault())

    override fun getRowCount() = rows.size
    override fun getColumnCount() = columns.size
    override fun getColumnName(column: Int) = columns[column]

    override fun getValueAt(row: Int, column: Int): Any {
        val e = rows[row]
        return when (column) {
            0 -> e.at?.let { format.format(it) } ?: e.atText.ifEmpty { "unknown" }
            1 -> e.kind.label
            2 -> e.version?.let { "v$it" }.orEmpty()
            3 -> sidesText(e)
            else -> e.title + if (e.detail.isNotBlank()) ": ${e.detail}" else ""
        }
    }

    fun update(events: List<TrajectoryEvent>) {
        rows = events
        fireTableDataChanged()
    }

    companion object {
        fun sidesText(e: TrajectoryEvent) = when {
            e.inKb && e.inProject -> "Both"
            e.inKb -> "Knowledge base"
            else -> "Project"
        }
    }
}

/**
 * One idea's timeline: a filter row (kinds, version), the notes that say what is missing, and a table of events.
 * Double-click or Enter opens the first target of the selected row; the context menu lists all of them.
 */
class TrajectoryPanel(
    private val project: Project,
    val trajectory: Trajectory,
    private val onReload: () -> Unit,
    private val open: (Project, NavTarget) -> Unit = { p, t -> TrajectoryNavigator.open(p, t) }
) : JPanel(BorderLayout()) {

    private val model = TrajectoryTableModel()
    private val table = JBTable(model).apply {
        setShowGrid(false); rowHeight = JBUI.scale(26); emptyText.text = "No events match the filters"
    }
    private val kindBoxes = linkedMapOf<EventKind, JBCheckBox>()
    private val versionBox = JComboBox<String>()

    init {
        val head = JPanel(BorderLayout())
        val versionText = trajectory.currentVersion?.let { ", version $it" }.orEmpty()
        val title = (trajectory.title ?: trajectory.ideaId) + " (" + trajectory.ideaId + ")" + (trajectory.status?.let { ", $it" }.orEmpty()) + versionText
        head.add(JBLabel(title).apply { border = JBUI.Borders.empty(6, 8, 2, 8) }, BorderLayout.NORTH)
        if (trajectory.notes.isNotEmpty()) {
            head.add(JBLabel("<html>" + trajectory.notes.joinToString("<br>") { escape(it) } + "</html>").apply {
                foreground = UIUtil.getContextHelpForeground(); border = JBUI.Borders.empty(0, 8, 4, 8)
            }, BorderLayout.CENTER)
        }
        val filters = JPanel(FlowLayout(FlowLayout.LEFT, 8, 2))
        val present = trajectory.events.groupingBy { it.kind }.eachCount()
        for (kind in EventKind.entries.filter { it in present }) {
            val box = JBCheckBox("${kind.label} (${present[kind]})", true).apply { addActionListener { refilter() } }
            kindBoxes[kind] = box
            filters.add(box)
        }
        val versions = trajectory.events.mapNotNull { it.version }.toSortedSet()
        versionBox.addItem(ALL_VERSIONS)
        versions.forEach { versionBox.addItem("v$it") }
        versionBox.addActionListener { refilter() }
        if (versions.size > 1) { filters.add(JBLabel("Version:")); filters.add(versionBox) }
        filters.add(ActionLink("Reload") { onReload() })
        head.add(filters, BorderLayout.SOUTH)
        add(head, BorderLayout.NORTH)

        table.columnModel.getColumn(0).preferredWidth = JBUI.scale(130)
        table.columnModel.getColumn(1).preferredWidth = JBUI.scale(90)
        table.columnModel.getColumn(2).preferredWidth = JBUI.scale(50)
        table.columnModel.getColumn(3).preferredWidth = JBUI.scale(110)
        table.columnModel.getColumn(4).preferredWidth = JBUI.scale(700)
        table.setDefaultRenderer(Any::class.java, object : ColoredTableCellRenderer() {
            override fun customizeCellRenderer(t: JTable, value: Any?, selected: Boolean, hasFocus: Boolean, row: Int, column: Int) {
                val e = model.rows[t.convertRowIndexToModel(row)]
                val text = value?.toString().orEmpty()
                if (column == 1) icon = iconOf(e.kind)
                append(text, if (column == 0 || column == 3) SimpleTextAttributes.GRAYED_ATTRIBUTES else SimpleTextAttributes.REGULAR_ATTRIBUTES)
                if (column == 4) toolTipText = "<html>${escape(e.title)}<br>${escape(e.detail)}</html>"
            }
        })
        table.addMouseListener(object : MouseAdapter() {
            override fun mouseClicked(e: MouseEvent) { if (e.clickCount == 2) openSelected() }
            override fun mousePressed(e: MouseEvent) = popup(e)
            override fun mouseReleased(e: MouseEvent) = popup(e)
        })
        table.addKeyListener(object : KeyAdapter() {
            override fun keyPressed(e: KeyEvent) { if (e.keyCode == KeyEvent.VK_ENTER) { openSelected(); e.consume() } }
        })
        add(JBScrollPane(table).apply { border = JBUI.Borders.empty() }, BorderLayout.CENTER)
        refilter()
    }

    private fun selectedEvent(): TrajectoryEvent? = table.selectedRow.takeIf { it >= 0 }?.let { model.rows.getOrNull(table.convertRowIndexToModel(it)) }

    fun openSelected() { selectedEvent()?.targets?.firstOrNull()?.let { open(project, it) } }

    private fun popup(e: MouseEvent) {
        if (!e.isPopupTrigger) return
        val row = table.rowAtPoint(e.point).takeIf { it >= 0 } ?: return
        table.setRowSelectionInterval(row, row)
        val event = selectedEvent() ?: return
        if (event.targets.isEmpty()) return
        val menu = JPopupMenu()
        event.targets.forEach { t -> menu.add(JMenuItem(t.label).apply { addActionListener { open(project, t) } }) }
        menu.show(table, e.x, e.y)
    }

    /** The events the current filters leave. */
    fun visibleEvents(): List<TrajectoryEvent> {
        val kinds = kindBoxes.filterValues { it.isSelected }.keys
        val version = (versionBox.selectedItem as? String)?.removePrefix("v")?.toIntOrNull()
        return trajectory.filtered(kinds, version)
    }

    private fun refilter() = model.update(visibleEvents())

    /** For tests: switch one kind on or off. */
    fun setKindShown(kind: EventKind, shown: Boolean) { kindBoxes[kind]?.isSelected = shown; refilter() }

    fun rowCount() = model.rowCount

    /** For tests: select the row at [index] of the table as shown. */
    fun selectRow(index: Int) = table.setRowSelectionInterval(index, index)

    fun rowKinds(): List<EventKind> = model.rows.map { it.kind }

    private fun iconOf(kind: EventKind) = when (kind) {
        EventKind.RESULT -> AllIcons.Actions.Commit
        EventKind.RUN -> AllIcons.Actions.Execute
        EventKind.EXPERIMENT -> AllIcons.Actions.Compile
        EventKind.CODE -> AllIcons.Vcs.Branch
        EventKind.PLAN -> AllIcons.Actions.Lightning
        EventKind.STATUS -> AllIcons.General.InspectionsEye
        else -> AllIcons.General.Information
    }

    private companion object {
        const val ALL_VERSIONS = "All versions"
        fun escape(s: String) = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    }
}
