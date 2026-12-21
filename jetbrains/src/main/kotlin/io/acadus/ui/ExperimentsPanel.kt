package io.acadus.ui

import com.intellij.icons.AllIcons
import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.Disposable
import com.intellij.openapi.actionSystem.ActionManager
import com.intellij.openapi.actionSystem.ActionPlaces
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.DefaultActionGroup
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ModalityState
import com.intellij.openapi.components.service
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.OpenFileDescriptor
import com.intellij.openapi.ide.CopyPasteManager
import com.intellij.openapi.options.ShowSettingsUtil
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.ProgressManager
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.DumbAwareAction
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.openapi.ui.JBPopupMenu
import com.intellij.openapi.ui.Messages
import com.intellij.openapi.util.Disposer
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.ui.ColoredTableCellRenderer
import com.intellij.ui.JBColor
import com.intellij.ui.OnePixelSplitter
import com.intellij.ui.SimpleTextAttributes
import com.intellij.ui.components.JBLabel
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.components.JBTabbedPane
import com.intellij.ui.components.JBTextArea
import com.intellij.ui.dsl.builder.AlignX
import com.intellij.ui.dsl.builder.panel
import com.intellij.ui.table.JBTable
import com.intellij.util.ui.JBUI
import io.acadus.adapters.exp.ExpCounts
import io.acadus.adapters.exp.ExperimentComparison
import io.acadus.adapters.exp.ExperimentEntry
import io.acadus.adapters.exp.ExperimentFormat
import io.acadus.adapters.exp.ExperimentService
import io.acadus.adapters.exp.ExperimentStatus
import io.acadus.engine.AcadusEvents
import io.acadus.engine.ExperimentPaths
import io.acadus.engine.ExperimentPromotion
import io.acadus.engine.ExperimentPromotionException
import io.acadus.engine.ExperimentResultException
import io.acadus.engine.ExperimentResultRecorder
import io.acadus.engine.PromotionRequest
import io.acadus.settings.AcadusConfigurable
import io.acadus.settings.AcadusRunnerSettings
import io.acadus.settings.RunnerKind
import java.awt.BorderLayout
import java.awt.CardLayout
import java.awt.Color
import java.awt.Graphics
import java.awt.FlowLayout
import java.awt.event.MouseAdapter
import java.awt.event.MouseEvent
import java.awt.datatransfer.StringSelection
import javax.swing.JComboBox
import javax.swing.JComponent
import javax.swing.JPanel
import javax.swing.JTable
import javax.swing.SwingUtilities
import javax.swing.Timer
import java.io.File

/**
 * The Experiments tab: the experiments of `.acadus/experiments/` with their progress, the planned
 * runs of the selected one, and its comparison. Only acadus-exp has experiments, so with the
 * built-in runner the tab shows a note that links to the runner setting. Actions are in
 * [ExperimentActions] (also reachable from the context menus).
 */
class ExperimentsPanel(private val project: Project, private val parent: Disposable) : JPanel(CardLayout()) {

    private val service get() = project.service<ExperimentService>()
    private val listModel = ExperimentListTableModel()
    private val runsModel = ExperimentRunsTableModel()
    private val compareModel = ExperimentCompareTableModel()
    private val statusLabel = JBLabel().apply { border = JBUI.Borders.empty(2, 8) }
    private var selectedStatus: ExperimentStatus? = null
    private var selectedComparison: ExperimentComparison? = null
    private val tabs = JBTabbedPane()

    private val listTable = JBTable(listModel).apply {
        setShowGrid(false)
        rowHeight = JBUI.scale(26)
        emptyText.text = "No experiments"
        emptyText.appendSecondaryText("An experiment is a file in .acadus/experiments/. See the documentation.", SimpleTextAttributes.GRAYED_ATTRIBUTES, null)
        setSelectionMode(javax.swing.ListSelectionModel.SINGLE_SELECTION)
    }
    private val runsTable = JBTable(runsModel).apply {
        setShowGrid(false); rowHeight = JBUI.scale(24); autoCreateRowSorter = true
        emptyText.text = "No runs planned"
    }
    private val compareTable = JBTable(compareModel).apply {
        setShowGrid(false); rowHeight = JBUI.scale(24); autoCreateRowSorter = true
        emptyText.text = "Nothing to compare yet"
    }

    private val noteCard = JPanel(FlowLayout(FlowLayout.LEFT)).apply {
        add(JBLabel("Experiments need the acadus-exp runner, and this project uses the built-in runner."))
        add(com.intellij.ui.components.ActionLink("Open the runner setting") {
            ShowSettingsUtil.getInstance().showSettingsDialog(project, AcadusConfigurable::class.java)
        })
    }
    private val mainCard = JPanel(BorderLayout())

    /**
     * acadus-exp is the runner and cannot be found: what to do, and nothing else. The tab used to show its
     * disabled toolbar and the error as one line cut off at both edges of the empty list.
     */
    private val missingCard = com.intellij.ui.dsl.builder.panel {
        row { label("acadus-exp is not installed").bold() }
        row {
            text(
                "Experiments run through acadus-exp, the runner this project is set to. Install it with uv, or switch " +
                    "this project to the built-in runner, which runs Python scripts on this machine and has no experiments.",
                maxLineLength = com.intellij.ui.dsl.builder.MAX_LINE_LENGTH_WORD_WRAP
            )
        }
        row {
            button("Install acadus-exp") { AcadusNotifications.installAcadusExp(project) }
                .applyToComponent { putClientProperty(com.intellij.ide.ui.laf.darcula.ui.DarculaButtonUI.DEFAULT_STYLE_KEY, true) }
            link("Use the built-in runner") {
                AcadusNotifications.useBuiltInRunner(project)
                reload()
            }
            link("Check again") { reload() }
        }
    }.withBorder(JBUI.Borders.empty(12))

    init {
        add(noteCard, NOTE)
        add(mainCard, MAIN)
        add(missingCard, MISSING)
        listTable.columnModel.getColumn(4).cellRenderer = ProgressRenderer()
        val textRenderer = object : ColoredTableCellRenderer() {
            override fun customizeCellRenderer(table: JTable, value: Any?, selected: Boolean, hasFocus: Boolean, row: Int, column: Int) {
                val r = table.convertRowIndexToModel(row)
                val text = listModel.cellText(r, column)
                val e = listModel.entries[r]
                when {
                    column == 0 -> append(text, SimpleTextAttributes.REGULAR_BOLD_ATTRIBUTES)
                    column == 3 && !e.valid -> { icon = AllIcons.General.Error; append(text, SimpleTextAttributes.ERROR_ATTRIBUTES) }
                    column == 3 -> { icon = stateIcon(e.state); append(text) }
                    column == 5 -> append(text, if (e.valid) SimpleTextAttributes.GRAYED_ATTRIBUTES else SimpleTextAttributes.ERROR_ATTRIBUTES)
                    else -> append(text, SimpleTextAttributes.GRAYED_ATTRIBUTES)
                }
            }
        }
        for (i in listOf(0, 1, 2, 3, 5)) listTable.columnModel.getColumn(i).cellRenderer = textRenderer
        runsTable.setDefaultRenderer(Any::class.java, object : ColoredTableCellRenderer() {
            override fun customizeCellRenderer(table: JTable, value: Any?, selected: Boolean, hasFocus: Boolean, row: Int, column: Int) {
                val text = value?.toString().orEmpty()
                if (column == 3) { icon = stateIcon(text); append(text) } else append(text, if (column == 0) SimpleTextAttributes.GRAYED_ATTRIBUTES else SimpleTextAttributes.REGULAR_ATTRIBUTES)
            }
        })
        compareTable.setDefaultRenderer(Any::class.java, object : ColoredTableCellRenderer() {
            override fun customizeCellRenderer(table: JTable, value: Any?, selected: Boolean, hasFocus: Boolean, row: Int, column: Int) {
                append(value?.toString().orEmpty(), if (column == 7) SimpleTextAttributes(SimpleTextAttributes.STYLE_PLAIN, JBColor(0xC7222D, 0xF75464)) else SimpleTextAttributes.REGULAR_ATTRIBUTES)
            }
        })
        for (t in listOf(runsTable, compareTable)) {
            t.setDefaultRenderer(Integer::class.java, t.getDefaultRenderer(Any::class.java))
            t.setDefaultRenderer(NumCell::class.java, t.getDefaultRenderer(Any::class.java))
            t.setDefaultRenderer(MeanStdCell::class.java, t.getDefaultRenderer(Any::class.java))
            t.setDefaultRenderer(String::class.java, t.getDefaultRenderer(Any::class.java))
        }

        tabs.addTab("Runs", JBScrollPane(runsTable).apply { border = JBUI.Borders.empty() })
        tabs.addTab("Comparison", JBScrollPane(compareTable).apply { border = JBUI.Borders.empty() })
        val detail = JPanel(BorderLayout()).apply {
            add(statusLabel, BorderLayout.NORTH)
            add(tabs, BorderLayout.CENTER)
        }
        val splitter = OnePixelSplitter(true, 0.35f).apply {
            firstComponent = JBScrollPane(listTable).apply { border = JBUI.Borders.empty() }
            secondComponent = detail
        }
        mainCard.add(createToolbar(), BorderLayout.NORTH)
        mainCard.add(splitter, BorderLayout.CENTER)

        listTable.selectionModel.addListSelectionListener { if (!it.valueIsAdjusting) loadDetail() }
        listTable.addMouseListener(popup { menu -> experimentMenu(menu) })
        runsTable.addMouseListener(object : MouseAdapter() {
            override fun mouseClicked(e: MouseEvent) { if (e.clickCount == 2) openSelectedRunLogs() }
            override fun mousePressed(e: MouseEvent) = runPopup(e)
            override fun mouseReleased(e: MouseEvent) = runPopup(e)
        })
        compareTable.addMouseListener(popup { menu ->
            menu.add(item("Promote to manuscript...") { promoteSelectedComparison() })
        })

        project.messageBus.connect(parent).subscribe(AcadusEvents.TOPIC, object : AcadusEvents {
            override fun experimentsChanged() = SwingUtilities.invokeLater { reload() }
            override fun runsChanged() = SwingUtilities.invokeLater { if (isShowing && anyRunning()) reload() }
        })
        // acadus-exp writes the state files without telling the IDE: look again while one experiment runs.
        val timer = Timer(4_000) {
            if (!isShowing) return@Timer
            if (anyRunning()) { reload(); return@Timer }
            // Reading the state files is file I/O, so it is not done on the UI thread.
            ApplicationManager.getApplication().executeOnPooledThread {
                if (service.experimentsInFlight().isNotEmpty()) SwingUtilities.invokeLater { if (!project.isDisposed) reload() }
            }
        }
        timer.start()
        Disposer.register(parent) { timer.stop() }
        showCard()
        reload()
    }

    private fun anyRunning() = listModel.entries.any { it.state == "running" }

    /** Selects experiment [id] in the list; false when the list has no such experiment (yet). */
    fun select(id: String): Boolean {
        val row = listModel.entries.indexOfFirst { it.id == id }
        if (row < 0) return false
        val view = listTable.convertRowIndexToView(row)
        listTable.setRowSelectionInterval(view, view)
        listTable.scrollRectToVisible(listTable.getCellRect(view, 0, true))
        return true
    }

    private fun showCard() {
        val exp = AcadusRunnerSettings.getInstance(project).runner() == RunnerKind.ACADUS_EXP
        (layout as CardLayout).show(this, if (exp) MAIN else NOTE)
    }

    private fun createToolbar(): JComponent {
        val group = DefaultActionGroup().apply {
            add(action("Refresh", "Read the experiments again", AllIcons.Actions.Refresh) { reload() })
            addSeparator()
            add(action("Run", "Start the selected experiment", AllIcons.Actions.Execute, enabled = { selectedId() != null }) { selectedId()?.let { ExperimentActions.run(project, it, producerOf(it), targetOf(it)) } })
            add(action("Cancel", "Cancel the selected experiment", AllIcons.Actions.Suspend, enabled = { selectedEntry()?.let { it.state == "running" || (it.counts?.active ?: 0) > 0 } == true }) { selectedId()?.let { ExperimentActions.cancel(project, it) } })
            add(action("Aggregate", "Write the aggregate of the finished runs", AllIcons.Actions.Compile, enabled = { selectedId() != null }) { selectedId()?.let { ExperimentActions.aggregate(project, it) } })
            addSeparator()
            add(action("Open Experiment File", "Open the experiment's YAML file", AllIcons.Actions.EditSource, enabled = { selectedId() != null }) { selectedId()?.let { ExperimentActions.openFile(project, it) } })
            add(action("Open Logs", "Open the logs of the selected run", AllIcons.Actions.ShowAsTree, enabled = { selectedRunId() != null }) { openSelectedRunLogs() })
            add(action("Promote to Manuscript", "Insert the selected number into the open .tex file", AllIcons.Actions.Upload, enabled = { promotable() }) { promoteSelected() })
            add(action("Record Result", "Record the experiment as one result in the knowledge base", AllIcons.Actions.Commit, enabled = { selectedId() != null }) { selectedId()?.let { ExperimentActions.recordResult(project, it) } })
        }
        val toolbar = ActionManager.getInstance().createActionToolbar(ActionPlaces.TOOLBAR, group, true)
        toolbar.targetComponent = this
        return toolbar.component
    }

    private fun action(text: String, description: String, icon: javax.swing.Icon, enabled: () -> Boolean = { true }, run: () -> Unit) =
        object : DumbAwareAction(text, description, icon) {
            override fun getActionUpdateThread() = ActionUpdateThread.EDT
            override fun update(e: AnActionEvent) { e.presentation.isEnabled = enabled() }
            override fun actionPerformed(e: AnActionEvent) = run()
        }

    private fun item(text: String, run: () -> Unit) = javax.swing.JMenuItem(text).apply { addActionListener { run() } }

    private fun popup(fill: (JBPopupMenu) -> Unit) = object : MouseAdapter() {
        private fun show(e: MouseEvent) {
            if (!e.isPopupTrigger) return
            val table = e.component as JTable
            val row = table.rowAtPoint(e.point).takeIf { it >= 0 } ?: return
            table.setRowSelectionInterval(row, row)
            JBPopupMenu().also(fill).show(e.component, e.x, e.y)
        }
        override fun mousePressed(e: MouseEvent) = show(e)
        override fun mouseReleased(e: MouseEvent) = show(e)
    }

    private fun experimentMenu(menu: JBPopupMenu) {
        val id = selectedId() ?: return
        menu.add(item("Run...") { ExperimentActions.run(project, id, producerOf(id), targetOf(id)) })
        menu.add(item("Cancel") { ExperimentActions.cancel(project, id) }.apply { isEnabled = selectedEntry()?.let { it.state == "running" || (it.counts?.active ?: 0) > 0 } == true })
        menu.add(item("Aggregate") { ExperimentActions.aggregate(project, id) })
        menu.addSeparator()
        menu.add(item("Open Experiment File") { ExperimentActions.openFile(project, id) })
        menu.add(item("Record Result...") { ExperimentActions.recordResult(project, id) })
        selectedEntry()?.tests?.firstOrNull()?.let { test ->
            menu.add(item("Idea Trajectory") { TrajectoryTab.open(project, test.idea) })
        }
    }

    private fun runPopup(e: MouseEvent) {
        if (!e.isPopupTrigger) return
        val row = runsTable.rowAtPoint(e.point).takeIf { it >= 0 } ?: return
        runsTable.setRowSelectionInterval(row, row)
        JBPopupMenu().apply {
            add(item("Open Logs") { openSelectedRunLogs() }.apply { isEnabled = selectedRunId() != null })
            add(item("Promote this run's value...") { promoteSelectedRun() }.apply { isEnabled = selectedRunId() != null })
        }.show(e.component, e.x, e.y)
    }

    private fun selectedEntry(): ExperimentEntry? = listTable.selectedRow.takeIf { it >= 0 }?.let { listModel.entries.getOrNull(listTable.convertRowIndexToModel(it)) }
    private fun selectedId() = selectedEntry()?.id
    private fun producerOf(id: String) = listModel.entries.firstOrNull { it.id == id }?.producer
    private fun targetOf(id: String) = listModel.entries.firstOrNull { it.id == id }?.target

    private fun selectedRunId(): String? = runsTable.selectedRow.takeIf { it >= 0 }
        ?.let { runsModel.runs.getOrNull(runsTable.convertRowIndexToModel(it))?.runId }

    private fun promotable() = (tabs.selectedIndex == 1 && compareTable.selectedRow >= 0) || (tabs.selectedIndex == 0 && selectedRunId() != null)

    private fun openSelectedRunLogs() {
        val runId = selectedRunId() ?: return
        if (!openRunLogs(project, runId)) {
            Messages.showInfoMessage(project, "Run $runId has no log files yet.", "Experiments")
        }
    }

    // --- Loading -----------------------------------------------------------------------------

    fun reload() {
        showCard()
        if (AcadusRunnerSettings.getInstance(project).runner() != RunnerKind.ACADUS_EXP) return
        val keep = selectedId()
        ApplicationManager.getApplication().executeOnPooledThread {
            if (io.acadus.adapters.exp.AcadusExpCli.resolve(project) == null) {
                SwingUtilities.invokeLater { if (!project.isDisposed) (layout as CardLayout).show(this, MISSING) }
                return@executeOnPooledThread
            }
            val answer = service.list()
            SwingUtilities.invokeLater {
                if (project.isDisposed) return@invokeLater
                listModel.setEntries(answer.value.orEmpty())
                listTable.emptyText.text = answer.error ?: "No experiments"
                val row = listModel.entries.indexOfFirst { it.id == keep }.takeIf { it >= 0 } ?: if (listModel.entries.size == 1) 0 else -1
                if (row >= 0) {
                    if (listTable.selectedRow != row) listTable.setRowSelectionInterval(row, row) else loadDetail()
                } else if (keep != null) clearDetail()
            }
        }
    }

    private fun clearDetail() {
        selectedStatus = null; selectedComparison = null
        runsModel.setRuns(emptyList()); compareModel.setComparison(null)
        statusLabel.text = ""
    }

    private fun loadDetail() {
        val entry = selectedEntry()
        if (entry == null) { clearDetail(); return }
        if (!entry.valid) {
            clearDetail()
            statusLabel.text = "Invalid experiment: " + entry.problems.joinToString("; ")
            return
        }
        val id = entry.id
        ApplicationManager.getApplication().executeOnPooledThread {
            val status = service.status(id)
            val compare = if (status.ok) service.compare(id) else null
            SwingUtilities.invokeLater {
                if (project.isDisposed || selectedId() != id) return@invokeLater
                selectedStatus = status.value
                selectedComparison = compare?.value
                runsModel.setRuns(status.value?.runs.orEmpty())
                compareModel.setComparison(compare?.value)
                statusLabel.text = summaryLine(status.value, status.error, compare?.error)
                compareTable.emptyText.text = when {
                    compare?.error != null -> compare.error!!
                    selectedComparison?.hasNoValues == true -> "No finished run has produced a number yet"
                    else -> "Nothing to compare yet"
                }
            }
        }
    }

    // --- Promotion ---------------------------------------------------------------------------

    private fun promoteSelected() { if (tabs.selectedIndex == 1) promoteSelectedComparison() else promoteSelectedRun() }

    private fun promoteSelectedComparison() {
        val id = selectedId() ?: return
        val row = compareTable.selectedRow.takeIf { it >= 0 }?.let { compareModel.rows.getOrNull(compareTable.convertRowIndexToModel(it)) } ?: return
        if (row.metric.isEmpty() || row.stats == null || row.stats.n == 0) {
            Messages.showInfoMessage(project, "No finished run of ${row.configuration.key} has a number to promote.", "Promote to manuscript")
            return
        }
        ExperimentActions.promote(project, id, row.metric, configId = row.configuration.id, label = "${row.configuration.key}, ${row.metric}")
    }

    private fun promoteSelectedRun() {
        val id = selectedId() ?: return
        val runId = selectedRunId() ?: return
        val metrics = selectedComparison?.metrics.orEmpty()
        if (metrics.isEmpty()) { Messages.showInfoMessage(project, "The producer declares no value artifact to promote.", "Promote to manuscript"); return }
        val metric = if (metrics.size == 1) metrics.single() else Messages.showEditableChooseDialog("Metric:", "Promote run value", null, metrics.toTypedArray(), metrics.first(), null) ?: return
        ExperimentActions.promote(project, id, metric, runId = runId, label = "run $runId, $metric")
    }

    companion object {
        private const val NOTE = "note"
        private const val MAIN = "main"
        private const val MISSING = "missing"

        fun stateIcon(state: String?): javax.swing.Icon = when (state) {
            "running" -> AllIcons.Process.Step_passive
            "queued", "pending", "not-started" -> AllIcons.RunConfigurations.TestNotRan
            "finished", "complete" -> AllIcons.RunConfigurations.TestPassed
            "failed" -> AllIcons.RunConfigurations.TestFailed
            "cancelled", "incomplete" -> AllIcons.RunConfigurations.TestIgnored
            "lost" -> AllIcons.RunConfigurations.TestUnknown
            else -> AllIcons.RunConfigurations.TestNotRan
        }

        /** The line above the run table: state, progress, the driver, why it stopped, warnings. */
        fun summaryLine(s: ExperimentStatus?, statusError: String?, compareError: String?): String {
            if (s == null) return statusError ?: ""
            val parts = mutableListOf("${s.state}: ${ExperimentFormat.progress(s.counts)} runs ended")
            ExperimentFormat.problemText(s.counts).takeIf { it.isNotEmpty() }?.let { parts += it }
            if (s.counts.active > 0) parts += "${s.counts.active} in progress"
            if (s.driverAlive) parts += "driver alive (pid ${s.driverPid})"
            if (s.driverLost) parts += "the driver died; its runs may still be going"
            else if (s.stopped != null) parts += "stopped: ${s.stopped}"
            s.target?.let { parts += "target $it" }
            s.warnings.firstOrNull()?.let { parts += it }
            return parts.joinToString(", ")
        }
    }
}

/** The progress bar of a row: finished (green), failed, cancelled, or lost (red), in progress (blue), the rest grey. */
private class ProgressRenderer : javax.swing.table.TableCellRenderer {
    private val bar = object : JPanel() {
        var counts: ExpCounts? = null
        var label = ""
        override fun paintComponent(g: Graphics) {
            val w = width; val h = height
            g.color = background; g.fillRect(0, 0, w, h)
            val c = counts
            val bh = JBUI.scale(10); val y = (h - bh) / 2
            g.font = font.deriveFont(font.size2D - 1)
            val textWidth = g.fontMetrics.stringWidth(label) + 8
            val barWidth = maxOf(10, w - 8 - textWidth)
            g.color = JBColor(Color(0xDDDDDD), Color(0x4A4D50)); g.fillRect(4, y, barWidth, bh)
            if (c != null && c.planned > 0) {
                val full = barWidth
                var x = 4
                fun seg(n: Int, color: Color) { val sw = (full.toLong() * n / c.planned).toInt(); g.color = color; g.fillRect(x, y, sw, bh); x += sw }
                seg(c.finished, JBColor(Color(0x59A869), Color(0x499C54)))
                seg(c.problems, JBColor(Color(0xC7222D), Color(0xF75464)))
                seg(c.active, JBColor(Color(0x3592C4), Color(0x3592C4)))
            }
            g.color = foreground
            g.drawString(label, w - textWidth + 2, y + bh - 1)
        }
    }

    override fun getTableCellRendererComponent(table: JTable, value: Any?, selected: Boolean, hasFocus: Boolean, row: Int, column: Int): java.awt.Component {
        val e = value as? ExperimentEntry
        bar.counts = e?.counts
        bar.label = ExperimentFormat.progress(e?.counts)
        bar.background = if (selected) table.selectionBackground else table.background
        bar.foreground = table.foreground
        bar.toolTipText = e?.counts?.let { ExperimentFormat.progress(it) + " ended" + ExperimentFormat.problemText(it).let { p -> if (p.isEmpty()) "" else ", $p" } }
        return bar
    }
}

/** What the tab's buttons do; each runs its work in the background and reports in a notification. Call on the EDT. */
object ExperimentActions {

    fun notify(project: Project, content: String, type: NotificationType = NotificationType.INFORMATION) {
        NotificationGroupManager.getInstance().getNotificationGroup("Acadus")?.createNotification("Experiments", content, type)?.notify(project)
    }

    fun openFile(project: Project, id: String) {
        val file = File(project.basePath ?: return, ExperimentPaths.experimentFile(id))
        val vf = LocalFileSystem.getInstance().refreshAndFindFileByIoFile(file)
        if (vf == null) { notify(project, "${file.name} was not found.", NotificationType.WARNING); return }
        FileEditorManager.getInstance(project).openEditor(OpenFileDescriptor(project, vf), true)
    }

    /**
     * Picks a target (the picker of a producer run, preselecting the experiment's own), shows the
     * plan from `--dry-run` as a question, and starts the experiment only on a yes.
     */
    fun run(project: Project, id: String, producerId: String?, experimentTarget: String?) {
        val service = project.service<ExperimentService>()
        val target = when (val choice = TargetPicker.choose(project, producerId ?: id, experimentTarget)) {
            is TargetPicker.Choice.Cancelled -> return
            is TargetPicker.Choice.Chosen -> choice.target
        }
        var plan: io.acadus.adapters.exp.ExpAnswer<io.acadus.adapters.exp.ExperimentPlan>? = null
        ProgressManager.getInstance().runProcessWithProgressSynchronously({ plan = service.dryRun(id, target) }, "Planning experiment $id", true, project)
        val answer = plan ?: return
        val value = answer.value
        if (value == null) { Messages.showErrorDialog(project, answer.error ?: "acadus-exp did not answer.", "Experiment $id"); return }
        val extra = value.warnings.joinToString("\n").let { if (it.isEmpty()) "" else "\n\n$it" }
        val rerun = value.toRun == 0 && value.skipped > 0
        val question = value.summary() + extra + if (rerun) "\n\nEvery run already finished at this commit. Start anyway to run them all again?" else "\n\nStart it?"
        if (Messages.showYesNoDialog(project, question, "Run experiment $id", "Start", "Cancel", Messages.getQuestionIcon()) != Messages.YES) return
        background(project, "Starting experiment $id") {
            val started = service.start(id, target, rerun)
            if (!started.ok) notify(project, "Experiment $id did not start: ${started.error}", NotificationType.ERROR)
        }
    }

    fun cancel(project: Project, id: String) = background(project, "Cancelling experiment $id") {
        val r = project.service<ExperimentService>().cancel(id)
        notify(project, if (r.ok) "Experiment $id cancelled." else "Cancelling $id failed: ${r.error}", if (r.ok) NotificationType.INFORMATION else NotificationType.ERROR)
    }

    fun aggregate(project: Project, id: String) = background(project, "Aggregating experiment $id") {
        val r = project.service<ExperimentService>().aggregate(id)
        val v = r.value
        notify(
            project,
            if (v != null) "Aggregated ${v.runs} runs of $id into ${v.configurations} configurations (${v.path ?: ExperimentPaths.aggregateFile(id)})${if (v.reused) ", unchanged" else ""}."
            else "Aggregating $id failed: ${r.error}",
            if (v != null) NotificationType.INFORMATION else NotificationType.ERROR
        )
    }

    /** Asks for the statistic and format of a number from the comparison, or of a run's value, then promotes it. */
    fun promote(project: Project, id: String, metric: String, configId: String? = null, runId: String? = null, label: String) {
        val promotion = ExperimentPromotion(project)
        val editor = promotion.currentTexEditor()
        val dialog = PromoteDialog(project, label, withStat = runId == null, hasTexFile = editor != null)
        if (!dialog.showAndGet()) return
        val request = PromotionRequest(id, metric, configId, dialog.stat(), runId, dialog.format().ifBlank { null })
        background(project, "Promoting $label to the manuscript") { indicator ->
            try {
                val result = promotion.promote(request, editor, indicator)
                if (result.inserted) notify(project, "Inserted ${result.snippet}.")
                else {
                    ApplicationManager.getApplication().invokeLater { CopyPasteManager.getInstance().setContents(StringSelection(result.snippet)) }
                    notify(project, "Declared ${result.artifactId}. No .tex file was open, so ${result.snippet} is on the clipboard: paste it where the number belongs.")
                }
            } catch (e: ExperimentPromotionException) {
                notify(project, e.message ?: "The value could not be promoted.", NotificationType.WARNING)
            }
        }
    }

    fun recordResult(project: Project, id: String) {
        val status = project.service<ExperimentService>().status(id)
        val value = status.value
        if (value == null) { Messages.showErrorDialog(project, status.error ?: "acadus-exp did not answer.", "Experiment $id"); return }
        val dialog = RecordResultDialog(project, id, value.tests.joinToString(", "), value.counts.finished, value.counts.planned)
        if (!dialog.showAndGet()) return
        background(project, "Recording experiment $id in the knowledge base") { indicator ->
            try {
                val info = ExperimentResultRecorder(project).record(id, dialog.outcome(), dialog.statement(), dialog.tests(), indicator)
                if (info.success && info.resultId != null) {
                    DiscussResultFlow.offer(
                        project,
                        "${info.message} It cites ${info.runs} runs${if (info.experimentIncluded) "" else "; this acadus-kb is older and stored it without the experiment block"}.",
                        io.acadus.trajectory.ResultFacts(info.resultId, dialog.outcome(), dialog.statement(), dialog.tests())
                    )
                } else {
                    notify(
                        project,
                        if (info.success) "${info.message} It cites ${info.runs} runs." else info.message,
                        if (info.success) NotificationType.INFORMATION else NotificationType.ERROR
                    )
                }
            } catch (e: ExperimentResultException) {
                notify(project, e.message ?: "Recording failed.", NotificationType.ERROR)
            }
        }
    }

    private fun background(project: Project, title: String, work: (ProgressIndicator) -> Unit) {
        object : Task.Backgroundable(project, title, true) {
            override fun run(indicator: ProgressIndicator) {
                work(indicator)
                if (!project.isDisposed) project.messageBus.syncPublisher(AcadusEvents.TOPIC).experimentsChanged()
            }
        }.queue()
    }
}

/** Which statistic and which format to promote. A run's value has no statistic to choose. */
class PromoteDialog(project: Project, private val label: String, private val withStat: Boolean, private val hasTexFile: Boolean) : DialogWrapper(project) {
    private val statBox = JComboBox(arrayOf("mean", "std", "min", "max", "n"))
    private val formatField = com.intellij.ui.components.JBTextField(PromotionRequest.DEFAULT_FORMAT)

    init { title = "Promote to manuscript"; setOKButtonText("Promote"); init() }

    fun stat(): String = if (withStat) statBox.selectedItem as String else "mean"
    fun format(): String = if (stat() == "n" && formatField.text == PromotionRequest.DEFAULT_FORMAT) "" else formatField.text.trim()

    override fun createCenterPanel(): JComponent = panel {
        row { label("Number: $label") }
        if (withStat) row("Statistic:") { cell(statBox) }
        row("Format:") { cell(formatField).align(AlignX.FILL).comment("A printf format such as %.3f, or empty for the number as it is.") }
        row { comment(if (hasTexFile) "Inserts \\acadusvalue{...} at the caret of the open .tex file." else "No .tex file is open: the macro is copied to the clipboard instead.") }
    }
}

/** The outcome and the statement of a result, which are the person's words. */
class RecordResultDialog(project: Project, private val id: String, private val idea: String, private val finished: Int, private val planned: Int) : DialogWrapper(project) {
    private val outcomeBox = JComboBox(ExperimentResultRecorder.OUTCOME_CHOICES.toTypedArray())
    private val statement = JBTextArea(4, 50).apply { lineWrap = true; wrapStyleWord = true }
    private val tests = com.intellij.ui.components.JBTextField()

    init { title = "Record experiment $id as a result"; setOKButtonText("Record result"); init() }

    fun outcome(): String = outcomeBox.selectedItem as String
    fun statement(): String = statement.text.trim()
    fun tests(): String = tests.text.trim()

    override fun doValidate(): com.intellij.openapi.ui.ValidationInfo? =
        if (statement.text.isBlank()) com.intellij.openapi.ui.ValidationInfo("Write what the experiment showed.", statement) else null

    override fun createCenterPanel(): JComponent = panel {
        row { label("Cites $finished finished of $planned planned runs; testing ${idea.ifEmpty { "the idea version in the experiment file (none is declared)" }}.") }
        row("Outcome:") { cell(outcomeBox) }
        row("Statement:") { cell(JBScrollPane(statement)).align(AlignX.FILL) }
        row("Tests:") { cell(tests).align(AlignX.FILL).comment("Optional: <idea id>@<version> to override the experiment file.") }
        row { comment("acadus-kb files a status proposal for you to decide; the idea's status is not changed.") }
    }
}
