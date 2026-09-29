package com.jetbrains.acadus.ui

import com.intellij.openapi.actionSystem.ActionManager
import com.intellij.openapi.actionSystem.DefaultActionGroup
import com.intellij.openapi.components.service
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.OpenFileDescriptor
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.wm.ToolWindow
import com.intellij.openapi.wm.ToolWindowFactory
import com.intellij.openapi.ui.JBPopupMenu
import com.intellij.openapi.ui.popup.Balloon
import com.intellij.ui.GotItTooltip
import com.intellij.ui.components.JBScrollPane
import java.awt.Point as AwtPoint
import com.intellij.ui.content.ContentFactory
import com.intellij.ui.table.JBTable
import com.intellij.ui.treeStructure.Tree
import com.intellij.util.ui.JBUI
import java.awt.Point
import com.jetbrains.acadus.AcadusBundle
import com.jetbrains.acadus.actions.PropagateFromOutputsAction
import com.jetbrains.acadus.engine.AcadusEvents
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.StalenessDetector
import com.jetbrains.acadus.model.*
import com.jetbrains.acadus.settings.AcadusProjectSettings
import kotlinx.serialization.json.Json
import java.awt.BorderLayout
import java.awt.event.MouseAdapter
import java.awt.event.MouseEvent
import java.io.File
import java.time.Instant
import javax.swing.*
import javax.swing.table.AbstractTableModel
import javax.swing.tree.DefaultMutableTreeNode
import javax.swing.tree.DefaultTreeModel

// Typed node objects for accurate navigation.
sealed class AcadusNode(val label: String) {
    class ProducerNode(val producer: Producer) : AcadusNode("${producer.id}: ${producer.script}")
    class InputNode(val path: String) : AcadusNode(path)
    class ArtifactNode(val artifact: ArtifactDecl) :
        AcadusNode("${artifact.id} (${artifact.kind.name.lowercase()}) → ${artifact.path}")
    class BindingNode(val binding: Binding) : AcadusNode("→ ${binding.manuscriptPath}")
    override fun toString() = label
}

class AcadusToolWindowFactory : ToolWindowFactory {

    override fun createToolWindowContent(project: Project, toolWindow: ToolWindow) {
        val panel = AcadusToolWindowPanel(project)

        val content = ContentFactory.getInstance().createContent(panel, null, false)
        toolWindow.contentManager.addContent(content)

        project.messageBus.connect().subscribe(AcadusEvents.TOPIC, object : AcadusEvents {
            override fun graphRebuilt() {
                SwingUtilities.invokeLater { panel.refresh() }
            }
            override fun stalenessChanged(staleStatuses: List<StaleStatus>) {
                SwingUtilities.invokeLater { panel.refresh() }
            }
            override fun propagationCompleted() {
                SwingUtilities.invokeLater {
                    panel.refresh()
                    (panel.components.filterIsInstance<JTabbedPane>().firstOrNull()
                        ?.components?.filterIsInstance<RunsPanel>()?.firstOrNull()
                        ?: panel.findRunsPanel())?.reload()
                }
            }
        })
    }

    override fun shouldBeAvailable(project: Project) = true
}

private class AcadusToolWindowPanel(private val project: Project) : JPanel(BorderLayout()) {

    private val treeModel = DefaultTreeModel(DefaultMutableTreeNode("Provenance"))
    private val tree = Tree(treeModel)
    private val staleListModel = DefaultListModel<String>()
    private val staleList = JList(staleListModel)
    // The status behind each row of [staleList]; empty while it shows the "all fresh" placeholder.
    private var staleRows: List<StaleStatus> = emptyList()
    private val unboundListModel = DefaultListModel<String>()
    private val overleafPanel = OverleafPanel(project)
    private val zoteroPanel = ZoteroReferencesPanel(project)
    private val skillRegistryPanel = SkillRegistryPanel(project)

    init {
        // Toolbar with Regenerate All and Reindex actions.
        val am = ActionManager.getInstance()
        val toolbarGroup = DefaultActionGroup().apply {
            am.getAction("Acadus.RegenerateAllStale")?.let { add(it) }
            am.getAction("Acadus.CheckCitations")?.let { add(it) }
            am.getAction("Acadus.ReindexProject")?.let { add(it) }
            addSeparator()
            am.getAction("Acadus.OpenSettings")?.let { add(it) }
            am.getAction("Acadus.About")?.let { add(it) }
        }
        val toolbar = am.createActionToolbar("AcadusToolWindow", toolbarGroup, true)
        toolbar.targetComponent = this
        add(toolbar.component, BorderLayout.NORTH)

        val tabbedPane = JTabbedPane()

        val graphPanel = JPanel(BorderLayout()).apply {
            add(JBScrollPane(tree), BorderLayout.CENTER)
        }
        tabbedPane.addTab(AcadusBundle.message("toolWindow.provenanceTree"), graphPanel)

        val stalePanel = JPanel(BorderLayout()).apply {
            add(JBScrollPane(staleList), BorderLayout.CENTER)
        }
        tabbedPane.addTab(AcadusBundle.message("toolWindow.staleList"), stalePanel)

        // Q2: unbound artifacts panel — declared but zero bindings, and unknown anchor ids.
        val unboundList = JList(unboundListModel)
        val unboundPanel = JPanel(BorderLayout()).apply {
            add(JBScrollPane(unboundList), BorderLayout.CENTER)
        }
        tabbedPane.addTab("Unbound", unboundPanel)

        val runsPanel = RunsPanel(project)
        tabbedPane.addTab(AcadusBundle.message("toolWindow.runs"), runsPanel)

        tabbedPane.addTab("Overleaf", overleafPanel)

        tabbedPane.addTab("Zotero", zoteroPanel)

        tabbedPane.addTab(AcadusBundle.message("toolWindow.skillRegistry"), skillRegistryPanel)

        // ONB1: Get Started checklist above the tabbed pane
        val getStartedPanel = GetStartedPanel(project)
        val centerWrapper = JPanel(BorderLayout())
        centerWrapper.add(getStartedPanel, BorderLayout.NORTH)
        centerWrapper.add(tabbedPane, BorderLayout.CENTER)
        add(centerWrapper, BorderLayout.CENTER)

        tree.addMouseListener(object : MouseAdapter() {
            override fun mouseClicked(e: MouseEvent) {
                if (e.clickCount == 2) navigateToSelected()
            }
            override fun mousePressed(e: MouseEvent) = showTreePopup(e)
            override fun mouseReleased(e: MouseEvent) = showTreePopup(e)
        })

        staleList.addMouseListener(object : MouseAdapter() {
            override fun mouseClicked(e: MouseEvent) {
                if (e.clickCount == 2 && SwingUtilities.isLeftMouseButton(e)) {
                    staleRows.getOrNull(staleList.selectedIndex)?.let { navigateToArtifact(it.artifactId) }
                }
            }
            override fun mousePressed(e: MouseEvent) = showStalePopup(e)
            override fun mouseReleased(e: MouseEvent) = showStalePopup(e)
        })

        refresh()
    }

    // Popup triggers fire on press on macOS/Linux and on release on Windows, hence both listeners.
    private fun showStalePopup(e: MouseEvent) {
        if (!e.isPopupTrigger) return
        val index = staleList.locationToIndex(e.point)
        val status = staleRows.getOrNull(index) ?: return
        staleList.selectedIndex = index
        val producerId = project.service<ProvenanceGraphService>().producerForArtifact(status.artifactId)?.id ?: return
        JBPopupMenu().apply {
            add(menuItem(AcadusBundle.message("toolWindow.explainFreshness")) { ExplainFreshnessDialog(project, producerId).show() })
            add(menuItem(AcadusBundle.message("toolWindow.goToManuscript")) { navigateToArtifact(status.artifactId) })
            add(menuItem(AcadusBundle.message("toolWindow.propagateFromOutputs")) {
                PropagateFromOutputsAction.propagate(project, producerId)
            })
        }.show(e.component, e.x, e.y)
    }

    private fun showTreePopup(e: MouseEvent) {
        if (!e.isPopupTrigger) return
        val path = tree.getPathForLocation(e.x, e.y) ?: return
        tree.selectionPath = path
        val producerId = when (val node = (path.lastPathComponent as? DefaultMutableTreeNode)?.userObject) {
            is AcadusNode.ProducerNode -> node.producer.id
            is AcadusNode.ArtifactNode -> project.service<ProvenanceGraphService>().producerForArtifact(node.artifact.id)?.id
            else -> null
        } ?: return
        JBPopupMenu().apply {
            add(menuItem(AcadusBundle.message("toolWindow.explainFreshness")) { ExplainFreshnessDialog(project, producerId).show() })
        }.show(e.component, e.x, e.y)
    }

    private fun menuItem(text: String, onClick: () -> Unit) = JMenuItem(text).apply { addActionListener { onClick() } }

    /** The artifact's first manuscript binding, else its output file, else its producer's script. */
    private fun navigateToArtifact(artifactId: String) {
        val graphService = project.service<ProvenanceGraphService>()
        val basePath = project.basePath ?: return
        val lfs = LocalFileSystem.getInstance()
        val descriptor = graphService.bindingsForArtifact(artifactId).firstNotNullOfOrNull { binding ->
            lfs.findFileByPath("$basePath/${binding.manuscriptPath}")?.let { OpenFileDescriptor(project, it, binding.startOffset) }
        } ?: graphService.artifactDecl(artifactId)?.let { artifact ->
            lfs.findFileByPath("$basePath/${artifact.path}")?.let { OpenFileDescriptor(project, it) }
        } ?: graphService.producerForArtifact(artifactId)?.let { producer ->
            lfs.findFileByPath("$basePath/${producer.script}")?.let { OpenFileDescriptor(project, it) }
        } ?: return
        FileEditorManager.getInstance(project).openEditor(descriptor, true)
    }

    fun refresh() {
        refreshTree()
        refreshStaleList()
        refreshUnboundList()
        overleafPanel.refresh()
        zoteroPanel.reloadTrackedReferences()
        skillRegistryPanel.reload()
    }

    private fun refreshUnboundList() {
        unboundListModel.clear()
        val graphService = project.service<ProvenanceGraphService>()
        val graph = graphService.graph()

        // Artifacts declared in manifest with zero manuscript bindings.
        for (producer in graph.producers) {
            for (artifact in producer.artifacts) {
                val bindings = graphService.bindingsForArtifact(artifact.id)
                if (bindings.isEmpty()) {
                    unboundListModel.addElement("${artifact.id}: no manuscript binding (${artifact.path})")
                }
            }
        }

        // Bindings that reference an artifact id not in the graph.
        val knownIds = graph.producers.flatMap { it.artifacts }.map { it.id }.toSet()
        for (binding in graph.bindings) {
            if (binding.artifactId !in knownIds) {
                unboundListModel.addElement("${binding.artifactId}: unknown id in ${binding.manuscriptPath}")
            }
        }

        if (unboundListModel.isEmpty) {
            unboundListModel.addElement("All artifact ids are bound and declared")
        }
    }

    private fun refreshTree() {
        val graphService = project.service<ProvenanceGraphService>()
        val graph = graphService.graph()
        val root = DefaultMutableTreeNode("Provenance Graph")

        for (producer in graph.producers) {
            val producerNode = DefaultMutableTreeNode(AcadusNode.ProducerNode(producer))

            val inputsNode = DefaultMutableTreeNode("Inputs")
            for (input in producer.inputs) {
                inputsNode.add(DefaultMutableTreeNode(AcadusNode.InputNode(input)))
            }
            if (inputsNode.childCount > 0) producerNode.add(inputsNode)

            val artifactsNode = DefaultMutableTreeNode("Artifacts")
            for (artifact in producer.artifacts) {
                val artifactNode = DefaultMutableTreeNode(AcadusNode.ArtifactNode(artifact))
                val bindings = graphService.bindingsForArtifact(artifact.id)
                for (binding in bindings) {
                    artifactNode.add(DefaultMutableTreeNode(AcadusNode.BindingNode(binding)))
                }
                artifactsNode.add(artifactNode)
            }
            if (artifactsNode.childCount > 0) producerNode.add(artifactsNode)

            root.add(producerNode)
        }

        treeModel.setRoot(root)
        treeModel.reload()
        expandAll()
    }

    private fun refreshStaleList() {
        staleListModel.clear()
        val detector = project.service<StalenessDetector>()
        val stale = detector.allStale()
        staleRows = stale

        if (stale.isEmpty()) {
            staleListModel.addElement("All artifacts are fresh")
        } else {
            for (status in stale) {
                val reasonText = when (status.reason) {
                    StaleReason.INPUT_CHANGED -> AcadusBundle.message("stale.inputChanged")
                    StaleReason.OUTPUT_MISSING -> AcadusBundle.message("stale.outputMissing")
                    StaleReason.NEVER_PRODUCED -> AcadusBundle.message("stale.neverProduced")
                    StaleReason.VALUE_MISMATCH -> AcadusBundle.message("stale.valueMismatch")
                    StaleReason.OUTPUT_DRIFTED -> AcadusBundle.message("stale.outputDrifted")
                    StaleReason.NONE -> ""
                }
                staleListModel.addElement("${status.artifactId}: $reasonText")
            }
            // ONB2: show the stale-list Got It tooltip the first time the list becomes non-empty
            SwingUtilities.invokeLater {
                GotItTooltip("acadus.gotit.stale",
                    "Artifacts whose code or data changed. Double-click a row to open it in the manuscript, " +
                        "right-click for Explain Freshness, or use Regenerate All in the toolbar.")
                    .show(staleList) { _, _ -> AwtPoint(staleList.width / 2, staleList.height) }
            }
        }
    }

    private fun navigateToSelected() {
        val treeNode = tree.lastSelectedPathComponent as? DefaultMutableTreeNode ?: return
        val acadusNode = treeNode.userObject as? AcadusNode ?: return
        val basePath = project.basePath ?: return
        val lfs = LocalFileSystem.getInstance()

        when (acadusNode) {
            is AcadusNode.ProducerNode -> {
                val file = lfs.findFileByPath("$basePath/${acadusNode.producer.script}") ?: return
                FileEditorManager.getInstance(project).openTextEditor(
                    OpenFileDescriptor(project, file), true
                )
            }
            is AcadusNode.InputNode -> {
                val file = lfs.findFileByPath("$basePath/${acadusNode.path}") ?: return
                FileEditorManager.getInstance(project).openTextEditor(
                    OpenFileDescriptor(project, file), true
                )
            }
            is AcadusNode.ArtifactNode -> {
                val file = lfs.findFileByPath("$basePath/${acadusNode.artifact.path}") ?: return
                FileEditorManager.getInstance(project).openTextEditor(
                    OpenFileDescriptor(project, file), true
                )
            }
            is AcadusNode.BindingNode -> {
                val binding = acadusNode.binding
                val file = lfs.findFileByPath("$basePath/${binding.manuscriptPath}") ?: return
                FileEditorManager.getInstance(project).openTextEditor(
                    OpenFileDescriptor(project, file, binding.startOffset), true
                )
            }
        }
    }

    private fun expandAll() {
        var row = 0
        while (row < tree.rowCount) {
            tree.expandRow(row)
            row++
        }
    }

    fun findRunsPanel(): RunsPanel? {
        for (comp in components) {
            if (comp is JTabbedPane) {
                for (i in 0 until comp.tabCount) {
                    val c = comp.getComponentAt(i)
                    if (c is RunsPanel) return c
                }
            }
        }
        return null
    }
}

/** U2: Runs history table. Shows up to 200 most recent run records. */
private class RunsPanel(private val project: Project) : JPanel(BorderLayout()) {

    private val json = Json { ignoreUnknownKeys = true; prettyPrint = false }
    private var records: List<RunRecord> = emptyList()

    private val tableModel = object : AbstractTableModel() {
        val cols = listOf("Producer", "Timestamp", "Exit code", "Duration (ms)")
        override fun getRowCount() = records.size
        override fun getColumnCount() = cols.size
        override fun getColumnName(col: Int) = cols[col]
        override fun getValueAt(row: Int, col: Int): Any = when (col) {
            0 -> records[row].producerId
            1 -> records[row].timestamp ?: ""
            2 -> records[row].let {
                when {
                    it.cancelled -> "cancelled"
                    it.timedOut -> "timed out"
                    else -> it.exitCode
                }
            }
            3 -> records[row].durationMs?.toString() ?: ""
            else -> ""
        }
    }

    private val table = JBTable(tableModel)

    init {
        add(JBScrollPane(table), BorderLayout.CENTER)
        table.addMouseListener(object : MouseAdapter() {
            override fun mouseClicked(e: MouseEvent) {
                if (e.clickCount == 2) openSelectedRecord()
            }
        })
        reload()
    }

    fun reload() {
        val basePath = project.basePath ?: return
        val runsDir = File(basePath, ".acadus/runs")
        if (!runsDir.exists()) return

        val loaded = runsDir.listFiles { f -> f.extension == "json" }
            ?.mapNotNull { f -> runCatching { json.decodeFromString<RunRecord>(f.readText()) }.getOrNull() }
            ?.sortedByDescending { it.timestamp ?: "" }
            ?.take(200)
            ?: emptyList()

        val hadFailedBefore = records.any { it.exitCode != 0 }
        records = loaded
        tableModel.fireTableDataChanged()

        // ONB2: show the failed-run Got It tooltip the first time a failure appears
        if (!hadFailedBefore && records.any { it.exitCode != 0 }) {
            SwingUtilities.invokeLater {
                GotItTooltip("acadus.gotit.failedrun",
                    "Every run is recorded here. Double-click a failed run to open its stderr.")
                    .show(table) { _, _ -> AwtPoint(table.width / 2, table.height) }
            }
        }
    }

    private fun openSelectedRecord() {
        val row = table.selectedRow.takeIf { it >= 0 } ?: return
        val record = records.getOrNull(row) ?: return
        val basePath = project.basePath ?: return
        val runsDir = File(basePath, ".acadus/runs")

        // Try stderr first (more useful for debugging), then stdout.
        val filePath = when {
            record.stderrFile != null -> File(runsDir, record.stderrFile).path
            record.stdoutFile != null -> File(runsDir, record.stdoutFile).path
            else -> null
        }
        if (filePath != null) {
            val vf = LocalFileSystem.getInstance().findFileByPath(filePath) ?: return
            FileEditorManager.getInstance(project).openTextEditor(
                OpenFileDescriptor(project, vf), true
            )
        }
    }
}

/** Overleaf connection status and Connect/Pull/Push actions, next to the other tool window tabs. */
private class OverleafPanel(private val project: Project) : JPanel(BorderLayout()) {

    private val statusLabel = JLabel().apply { font = font.deriveFont(java.awt.Font.BOLD) }
    private val detailArea = JTextArea(6, 40).apply {
        isEditable = false
        isOpaque = false
        lineWrap = true
        wrapStyleWord = true
    }

    init {
        val am = ActionManager.getInstance()
        val toolbarGroup = DefaultActionGroup().apply {
            am.getAction("Acadus.ConnectOverleaf")?.let { add(it) }
            am.getAction("Acadus.PullFromOverleaf")?.let { add(it) }
            am.getAction("Acadus.PushToOverleaf")?.let { add(it) }
        }
        val toolbar = am.createActionToolbar("AcadusOverleafToolWindow", toolbarGroup, true)
        toolbar.targetComponent = this
        add(toolbar.component, BorderLayout.NORTH)

        val content = JPanel(BorderLayout())
        content.border = JBUI.Borders.empty(8)
        content.add(statusLabel, BorderLayout.NORTH)
        content.add(JBScrollPane(detailArea), BorderLayout.CENTER)
        add(content, BorderLayout.CENTER)

        refresh()
    }

    fun refresh() {
        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        if (ps.overleafRemoteUrl.isBlank()) {
            statusLabel.text = "Not connected to Overleaf"
            detailArea.text = "Connect this project's manuscript to an Overleaf project's git remote to keep " +
                "them in sync without leaving the IDE. Use Connect above, right-click the manuscript folder, " +
                "or Tools > Acadus > Connect to Overleaf…"
        } else {
            statusLabel.text = "Connected to ${ps.overleafRemoteUrl}"
            detailArea.text = buildString {
                appendLine("Last synced commit: ${ps.overleafLastSyncedCommit.ifBlank { "never synced yet" }}")
                appendLine(
                    if (ps.overleafAutoPullMinutes > 0) "Auto-pull every ${ps.overleafAutoPullMinutes} minute(s)."
                    else "Auto-pull is off. Pull manually above, or enable it in Settings > Tools > Acadus."
                )
            }
        }
    }
}
