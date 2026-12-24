package io.acadus.ui

import com.intellij.icons.AllIcons
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationActivationListener
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.actionSystem.ActionManager
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.DataSink
import com.intellij.openapi.actionSystem.DefaultActionGroup
import com.intellij.openapi.actionSystem.PlatformCoreDataKeys
import com.intellij.openapi.actionSystem.UiDataProvider
import com.intellij.openapi.components.service
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.OpenFileDescriptor
import com.intellij.openapi.fileTypes.FileTypeManager
import com.intellij.openapi.project.DumbAware
import com.intellij.openapi.project.DumbAwareAction
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.JBPopupMenu
import com.intellij.openapi.util.Key
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.wm.IdeFrame
import com.intellij.openapi.wm.ToolWindow
import com.intellij.openapi.wm.ToolWindowFactory
import com.intellij.ui.ColoredTableCellRenderer
import com.intellij.ui.ColoredTreeCellRenderer
import com.intellij.ui.GotItTooltip
import com.intellij.ui.JBColor
import com.intellij.ui.SimpleTextAttributes
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.content.Content
import com.intellij.ui.content.ContentFactory
import com.intellij.ui.table.JBTable
import com.intellij.ui.treeStructure.Tree
import com.intellij.util.Alarm
import com.intellij.util.ui.JBUI
import io.acadus.AcadusBundle
import io.acadus.actions.OpenAcadusDocsAction
import io.acadus.actions.PropagateFromOutputsAction
import io.acadus.actions.RegenerateRunner
import io.acadus.engine.AcadusEvents
import io.acadus.engine.ProvenanceGraphService
import io.acadus.engine.StalenessDetector
import io.acadus.model.*
import io.acadus.settings.AcadusProjectSettings
import io.acadus.ui.comments.CommentsPanel
import io.acadus.settings.AcadusWorkspaceSettings
import io.acadus.settings.AcadusWebHelpProvider
import kotlinx.serialization.json.Json
import java.awt.BorderLayout
import java.awt.event.HierarchyEvent
import java.awt.Point
import java.awt.event.MouseAdapter
import java.awt.event.MouseEvent
import java.io.File
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import javax.swing.*
import javax.swing.table.AbstractTableModel
import javax.swing.tree.DefaultMutableTreeNode
import javax.swing.tree.DefaultTreeModel

// Typed node objects for accurate navigation.
sealed class AcadusNode(val label: String) {
    class ProducerNode(val producer: Producer) : AcadusNode("${producer.id}: ${producer.runSummary}")
    class InputNode(val path: String) : AcadusNode(path)
    class ArtifactNode(val artifact: ArtifactDecl) :
        AcadusNode("${artifact.id} (${artifact.kind.name.lowercase()}) → ${artifact.path}")
    class BindingNode(val binding: Binding) : AcadusNode("→ ${binding.manuscriptPath}")
    class GroupNode(val name: String) : AcadusNode(name)
    override fun toString() = label
}

/** The documentation topic of a tool window tab, for the header's help button and for F1. */
internal val HELP_TOPIC: Key<String> = Key.create("acadus.helpTopic")

/**
 * The Acadus tool window: one header tab per area, so the tabs stay on one line however narrow
 * the window is, and every tab says where its documentation is (header button and F1).
 */
class AcadusToolWindowFactory : ToolWindowFactory, DumbAware {

    override fun createToolWindowContent(project: Project, toolWindow: ToolWindow) {
        // Set below, once everything that a refresh needs exists.
        var recompute: () -> Unit = {}
        val overview = OverviewPanel(project, toolWindow.disposable) { recompute() }
        val provenance = ProvenancePanel(project)
        val issues = IssuesPanel(project, toolWindow.disposable)
        val runs = RunsPanel(project, toolWindow.disposable)
        val zotero = ZoteroReferencesPanel(project)
        val experiments = ExperimentsPanel(project, toolWindow.disposable)

        val factory = ContentFactory.getInstance()
        fun add(component: JComponent, name: String, topic: String): Content {
            val content = factory.createContent(HelpTopicPanel(component, topic), name, false)
            content.isCloseable = false
            content.putUserData(HELP_TOPIC, topic)
            toolWindow.contentManager.addContent(content)
            return content
        }
        add(overview, "Overview", AcadusWebHelpProvider.TOPIC_HOME)
        add(provenance, "Provenance", AcadusWebHelpProvider.TOPIC_CONCEPTS)
        val issuesContent = add(issues, "Issues", AcadusWebHelpProvider.TOPIC_TROUBLESHOOTING)
        add(runs, AcadusBundle.message("toolWindow.runs"), AcadusWebHelpProvider.TOPIC_ARTIFACTS)
        add(experiments, "Experiments", AcadusWebHelpProvider.TOPIC_EXPERIMENTS)
        // Overleaf and the skill registry live in the Overview and in their own dialogs, so the
        // header keeps room for its buttons.
        add(zotero, "Zotero", AcadusWebHelpProvider.TOPIC_ZOTERO)
        add(CommentsPanel(project, toolWindow.disposable), "Comments", AcadusWebHelpProvider.TOPIC_MANUSCRIPT)

        val am = ActionManager.getInstance()
        // Two header buttons, so the tabs keep the room; the rest is in the gear menu.
        toolWindow.setTitleActions(listOfNotNull(
            am.getAction("Acadus.RegenerateAllStale"),
            DocsForSelectedTabAction(toolWindow)
        ))
        toolWindow.setAdditionalGearActions(DefaultActionGroup().apply {
            am.getAction("Acadus.CheckCitations")?.let { add(it) }
            am.getAction("Acadus.ReindexProject")?.let { add(it) }
            addSeparator()
            am.getAction("Acadus.OpenSettings")?.let { add(it) }
            am.getAction("Acadus.Docs")?.let { add(it) }
            am.getAction("Acadus.About")?.let { add(it) }
        })

        fun show(stale: List<StaleStatus>, facts: OverviewPanel.Facts) {
            overview.refresh(facts)
            provenance.refresh(stale)
            val issueCount = issues.refresh(stale)
            issuesContent.displayName = if (issueCount > 0) "Issues ($issueCount)" else "Issues"
        }

        // Staleness hashes inputs and outputs, so it is computed here, off the UI thread, once per
        // burst of events, and the three tabs show the same result.
        val refreshAlarm = Alarm(Alarm.ThreadToUse.POOLED_THREAD, toolWindow.disposable)
        fun refreshAll() {
            refreshAlarm.cancelAllRequests()
            refreshAlarm.addRequest({
                if (project.isDisposed) return@addRequest
                val stale = project.service<StalenessDetector>().allStale()
                val facts = OverviewPanel.Facts.compute(project, stale.size)
                ApplicationManager.getApplication().invokeLater({ show(stale, facts) }, { project.isDisposed })
            }, REFRESH_DELAY_MS)
            zotero.reloadTrackedReferences()
        }

        project.messageBus.connect(toolWindow.disposable).subscribe(AcadusEvents.TOPIC, object : AcadusEvents {
            override fun graphRebuilt() = refreshAll()
            override fun stalenessChanged(staleStatuses: List<StaleStatus>) = refreshAll()
            override fun propagationCompleted() {
                refreshAll()
                SwingUtilities.invokeLater { runs.reload() }
            }
            override fun pdfStateChanged() = refreshAll()
            override fun knowledgeBaseChanged() = refreshAll()
        })
        recompute = ::refreshAll
        // A program may have been installed, or a file added, while the tool window was hidden or the IDE in the back.
        overview.addHierarchyListener { event ->
            if (event.changeFlags and HierarchyEvent.SHOWING_CHANGED.toLong() != 0L && overview.isShowing) refreshAll()
        }
        ApplicationManager.getApplication().messageBus.connect(toolWindow.disposable)
            .subscribe(ApplicationActivationListener.TOPIC, object : ApplicationActivationListener {
                override fun applicationActivated(ideFrame: IdeFrame) {
                    if (overview.isShowing) refreshAll()
                }
            })
        // The last snapshot right away, then the live result.
        show(project.service<StalenessDetector>().lastKnownStale(), OverviewPanel.Facts.UNKNOWN)
        refreshAll()
    }

    private companion object {
        const val REFRESH_DELAY_MS = 150
    }

    override fun shouldBeAvailable(project: Project) = true
}

/** Wraps a tab so F1 (and anything else asking for HELP_ID) opens that tab's page. */
private class HelpTopicPanel(content: JComponent, private val topic: String) : JPanel(BorderLayout()), UiDataProvider {
    init {
        add(content, BorderLayout.CENTER)
    }

    override fun uiDataSnapshot(sink: DataSink) {
        sink[PlatformCoreDataKeys.HELP_ID] = topic
    }
}

/** The header's help button: the documentation page of whichever tab is showing. */
private class DocsForSelectedTabAction(private val toolWindow: ToolWindow) :
    DumbAwareAction("Documentation for This Tab", "Open the Acadus documentation page for the selected tab", AllIcons.Actions.Help) {

    override fun getActionUpdateThread() = ActionUpdateThread.EDT

    override fun actionPerformed(e: AnActionEvent) {
        val topic = toolWindow.contentManager.selectedContent?.getUserData(HELP_TOPIC) ?: AcadusWebHelpProvider.TOPIC_HOME
        OpenAcadusDocsAction(topic).actionPerformed(e)
    }
}

// --- Navigation shared by the tabs -----------------------------------------------------------

/** The artifact's first manuscript binding, else its output file, else its producer's script. */
internal fun navigateToArtifact(project: Project, artifactId: String) {
    val graphService = project.service<ProvenanceGraphService>()
    val basePath = project.basePath ?: return
    val lfs = LocalFileSystem.getInstance()
    val descriptor = graphService.bindingsForArtifact(artifactId).firstNotNullOfOrNull { binding ->
        lfs.findFileByPath("$basePath/${binding.manuscriptPath}")?.let { OpenFileDescriptor(project, it, binding.startOffset) }
    } ?: graphService.artifactDecl(artifactId)?.let { artifact ->
        lfs.findFileByPath("$basePath/${artifact.path}")?.let { OpenFileDescriptor(project, it) }
    } ?: graphService.producerForArtifact(artifactId)?.let { producer ->
        producer.script.takeIf { it.isNotEmpty() }?.let { lfs.findFileByPath("$basePath/$it") }?.let { OpenFileDescriptor(project, it) }
    } ?: return
    FileEditorManager.getInstance(project).openEditor(descriptor, true)
}

private fun openProjectFile(project: Project, relativePath: String, offset: Int = 0) {
    val basePath = project.basePath ?: return
    val file = LocalFileSystem.getInstance().findFileByPath("$basePath/$relativePath") ?: return
    FileEditorManager.getInstance(project).openEditor(OpenFileDescriptor(project, file, offset), true)
}

private fun menuItem(text: String, onClick: () -> Unit) = JMenuItem(text).apply { addActionListener { onClick() } }

internal fun reasonText(reason: StaleReason): String = when (reason) {
    StaleReason.INPUT_CHANGED -> AcadusBundle.message("stale.inputChanged")
    StaleReason.OUTPUT_MISSING -> AcadusBundle.message("stale.outputMissing")
    StaleReason.NEVER_PRODUCED -> AcadusBundle.message("stale.neverProduced")
    StaleReason.VALUE_MISMATCH -> AcadusBundle.message("stale.valueMismatch")
    StaleReason.OUTPUT_DRIFTED -> AcadusBundle.message("stale.outputDrifted")
    StaleReason.FINGERPRINT_VERSION -> AcadusBundle.message("stale.fingerprintVersion")
    StaleReason.NONE -> ""
}

private fun fileIcon(path: String): Icon = FileTypeManager.getInstance().getFileTypeByFileName(path.substringAfterLast('/')).icon
    ?: AllIcons.FileTypes.Any_type

// --- Provenance ------------------------------------------------------------------------------

/** Producers, their inputs and artifacts, and where the manuscript uses each artifact. */
private class ProvenancePanel(private val project: Project) : JPanel(BorderLayout()) {

    private val treeModel = DefaultTreeModel(DefaultMutableTreeNode())
    private val tree = Tree(treeModel)
    private var stale: Map<String, StaleReason> = emptyMap()

    init {
        tree.isRootVisible = false
        tree.showsRootHandles = true
        tree.emptyText.text = "No producers declared yet"
        tree.emptyText.appendSecondaryText("Register a producer", SimpleTextAttributes.LINK_PLAIN_ATTRIBUTES) {
            ActionManager.getInstance().getAction("Acadus.RegisterProducer")?.let { action ->
                ActionManager.getInstance().tryToExecute(action, null, tree, "AcadusToolWindow", true)
            }
        }
        tree.cellRenderer = object : ColoredTreeCellRenderer() {
            override fun customizeCellRenderer(
                tree: JTree, value: Any?, selected: Boolean, expanded: Boolean, leaf: Boolean, row: Int, hasFocus: Boolean
            ) {
                when (val node = (value as? DefaultMutableTreeNode)?.userObject) {
                    is AcadusNode.ProducerNode -> {
                        icon = if (node.producer.script.isEmpty()) AllIcons.Nodes.Console else fileIcon(node.producer.script)
                        append(node.producer.id, SimpleTextAttributes.REGULAR_BOLD_ATTRIBUTES)
                        append("  ${node.producer.runSummary}", SimpleTextAttributes.GRAYED_ATTRIBUTES)
                    }
                    is AcadusNode.GroupNode -> {
                        icon = AllIcons.Nodes.Folder
                        append(node.name, SimpleTextAttributes.GRAYED_ATTRIBUTES)
                    }
                    is AcadusNode.InputNode -> {
                        icon = fileIcon(node.path)
                        append(node.path)
                    }
                    is AcadusNode.ArtifactNode -> {
                        val artifact = node.artifact
                        icon = if (artifact.kind == ArtifactKind.FIGURE) AllIcons.FileTypes.Image else AllIcons.Debugger.Value
                        append(artifact.id)
                        append("  ${artifact.kind.name.lowercase()}, ${artifact.path}", SimpleTextAttributes.GRAYED_ATTRIBUTES)
                        stale[artifact.id]?.let { append("  ${reasonText(it).lowercase()}", STALE_ATTRIBUTES) }
                    }
                    is AcadusNode.BindingNode -> {
                        icon = fileIcon(node.binding.manuscriptPath)
                        append("used in ${node.binding.manuscriptPath}", SimpleTextAttributes.GRAYED_ATTRIBUTES)
                    }
                    else -> append(value?.toString().orEmpty())
                }
            }
        }
        add(JBScrollPane(tree).apply { border = JBUI.Borders.empty() }, BorderLayout.CENTER)

        tree.addMouseListener(object : MouseAdapter() {
            override fun mouseClicked(e: MouseEvent) {
                if (e.clickCount == 2 && SwingUtilities.isLeftMouseButton(e)) navigateToSelected()
            }
            override fun mousePressed(e: MouseEvent) = showPopup(e)
            override fun mouseReleased(e: MouseEvent) = showPopup(e)
        })
    }

    fun refresh(staleStatuses: List<StaleStatus>) {
        val graphService = project.service<ProvenanceGraphService>()
        val graph = graphService.graph()
        stale = staleStatuses.associate { it.artifactId to it.reason }
        val root = DefaultMutableTreeNode()
        for (producer in graph.producers) {
            val producerNode = DefaultMutableTreeNode(AcadusNode.ProducerNode(producer))
            if (producer.inputs.isNotEmpty()) {
                val inputs = DefaultMutableTreeNode(AcadusNode.GroupNode("Inputs"))
                producer.inputs.forEach { inputs.add(DefaultMutableTreeNode(AcadusNode.InputNode(it))) }
                producerNode.add(inputs)
            }
            for (artifact in producer.artifacts) {
                val artifactNode = DefaultMutableTreeNode(AcadusNode.ArtifactNode(artifact))
                graphService.bindingsForArtifact(artifact.id)
                    .distinctBy { it.manuscriptPath }
                    .forEach { artifactNode.add(DefaultMutableTreeNode(AcadusNode.BindingNode(it))) }
                producerNode.add(artifactNode)
            }
            root.add(producerNode)
        }
        treeModel.setRoot(root)
        treeModel.reload()
        // Producers and their artifacts open; the bindings under each artifact stay folded.
        for (i in 0 until root.childCount) tree.expandPath(javax.swing.tree.TreePath(arrayOf(root, root.getChildAt(i))))
    }

    private fun selectedNode(): AcadusNode? = (tree.lastSelectedPathComponent as? DefaultMutableTreeNode)?.userObject as? AcadusNode

    private fun navigateToSelected() {
        when (val node = selectedNode()) {
            is AcadusNode.ProducerNode -> openProjectFile(project, node.producer.script.ifEmpty { ".acadus/manifest.yaml" })
            is AcadusNode.InputNode -> openProjectFile(project, node.path)
            is AcadusNode.ArtifactNode -> navigateToArtifact(project, node.artifact.id)
            is AcadusNode.BindingNode -> openProjectFile(project, node.binding.manuscriptPath, node.binding.startOffset)
            else -> {}
        }
    }

    // Popup triggers fire on press on macOS and Linux and on release on Windows, hence both.
    private fun showPopup(e: MouseEvent) {
        if (!e.isPopupTrigger) return
        val path = tree.getPathForLocation(e.x, e.y) ?: return
        tree.selectionPath = path
        val producerId = when (val node = selectedNode()) {
            is AcadusNode.ProducerNode -> node.producer.id
            is AcadusNode.ArtifactNode -> project.service<ProvenanceGraphService>().producerForArtifact(node.artifact.id)?.id
            else -> null
        } ?: return
        JBPopupMenu().apply {
            add(menuItem(AcadusBundle.message("toolWindow.explainFreshness")) { ExplainFreshnessDialog(project, producerId).show() })
            add(menuItem(AcadusBundle.message("toolWindow.propagateFromOutputs")) { PropagateFromOutputsAction.propagate(project, producerId) })
            if (project.service<io.acadus.adapters.ExecutionService>().runnerKind() == io.acadus.settings.RunnerKind.ACADUS_EXP) {
                addSeparator()
                add(menuItem("Regenerate on Target…") { RegenerateRunner.regenerate(project, producerId) })
                add(menuItem("Check Target…") { CheckTargetAction.run(project, AcadusWorkspaceSettings.getInstance(project).lastTarget(producerId) ?: producerTarget(producerId)) })
            }
        }.show(e.component, e.x, e.y)
    }

    private fun producerTarget(producerId: String): String? =
        project.service<ProvenanceGraphService>().graph().producers.firstOrNull { it.id == producerId }?.target

    companion object {
        val STALE_ATTRIBUTES = SimpleTextAttributes(SimpleTextAttributes.STYLE_PLAIN, JBColor(0xC7222D, 0xF75464))
    }
}

// --- Issues ----------------------------------------------------------------------------------

/** A row of the Issues tab: one stale result, or the stale results of one producer that share a reason. */
internal sealed class StaleRow {
    data class One(val status: StaleStatus) : StaleRow()
    data class Group(val producerId: String, val reason: StaleReason, val members: List<StaleStatus>) : StaleRow()
}

/**
 * Folds the stale results of a producer that share a reason into one row when there are two or more: one
 * edited script used to make sixteen rows that all said "Input changed". The order of first appearance stays.
 */
internal fun groupStale(stale: List<StaleStatus>, producerOf: (String) -> String?): List<StaleRow> {
    val keyed = stale.groupBy { (producerOf(it.artifactId) ?: "") to it.reason }
    val seen = mutableSetOf<Pair<String, StaleReason>>()
    return buildList {
        for (status in stale) {
            val key = (producerOf(status.artifactId) ?: "") to status.reason
            val members = keyed.getValue(key)
            if (key.first.isEmpty() || members.size < 2) add(StaleRow.One(status))
            else if (seen.add(key)) add(StaleRow.Group(key.first, key.second, members))
        }
    }
}

internal fun staleGroupText(group: StaleRow.Group): String =
    "${group.producerId}: ${group.members.size} results stale, ${reasonText(group.reason).replaceFirstChar { it.lowercase() }}"

/** Everything that needs attention: stale artifacts, unbound artifacts, unknown ids, manifest problems. */
private class IssuesPanel(private val project: Project, private val parent: Disposable) : JPanel(BorderLayout()) {

    private sealed class Issue {
        class Stale(val status: StaleStatus) : Issue()
        class StaleGroup(val group: StaleRow.Group) : Issue()
        class Unbound(val artifact: ArtifactDecl) : Issue()
        class UnknownId(val binding: Binding) : Issue()
        class ManifestProblem(val message: String) : Issue()
    }

    private val treeModel = DefaultTreeModel(DefaultMutableTreeNode())
    private val tree = Tree(treeModel)
    private var tipShown = false

    init {
        tree.isRootVisible = false
        tree.showsRootHandles = true
        tree.emptyText.text = "Everything is up to date"
        tree.emptyText.appendSecondaryText("Nothing is stale, unbound, or broken.", SimpleTextAttributes.GRAYED_ATTRIBUTES, null)
        tree.cellRenderer = object : ColoredTreeCellRenderer() {
            override fun customizeCellRenderer(
                tree: JTree, value: Any?, selected: Boolean, expanded: Boolean, leaf: Boolean, row: Int, hasFocus: Boolean
            ) {
                when (val issue = (value as? DefaultMutableTreeNode)?.userObject as? Issue) {
                    is Issue.Stale -> {
                        icon = AllIcons.General.Warning
                        append(issue.status.artifactId)
                        append("  ${reasonText(issue.status.reason)}", SimpleTextAttributes.GRAYED_ATTRIBUTES)
                    }
                    is Issue.StaleGroup -> {
                        icon = AllIcons.General.Warning
                        append(issue.group.producerId, SimpleTextAttributes.REGULAR_BOLD_ATTRIBUTES)
                        append(": ${issue.group.members.size} results stale, ${reasonText(issue.group.reason).replaceFirstChar { it.lowercase() }}",
                            SimpleTextAttributes.GRAYED_ATTRIBUTES)
                    }
                    is Issue.Unbound -> {
                        icon = AllIcons.General.Information
                        append(issue.artifact.id)
                        append("  declared, but nothing in the manuscript uses it", SimpleTextAttributes.GRAYED_ATTRIBUTES)
                    }
                    is Issue.UnknownId -> {
                        icon = AllIcons.General.Error
                        append(issue.binding.artifactId)
                        append("  used in ${issue.binding.manuscriptPath}, but not declared in the manifest", SimpleTextAttributes.GRAYED_ATTRIBUTES)
                    }
                    is Issue.ManifestProblem -> {
                        icon = AllIcons.General.Error
                        append(issue.message)
                    }
                    null -> {}
                }
            }
        }
        add(JBScrollPane(tree).apply { border = JBUI.Borders.empty() }, BorderLayout.CENTER)

        tree.addMouseListener(object : MouseAdapter() {
            override fun mouseClicked(e: MouseEvent) {
                if (e.clickCount == 2 && SwingUtilities.isLeftMouseButton(e)) open(selected())
            }
            override fun mousePressed(e: MouseEvent) = showPopup(e)
            override fun mouseReleased(e: MouseEvent) = showPopup(e)
        })
        tree.addKeyListener(object : java.awt.event.KeyAdapter() {
            override fun keyPressed(e: java.awt.event.KeyEvent) {
                if (e.keyCode == java.awt.event.KeyEvent.VK_ENTER) open(selected())
            }
        })
    }

    private fun selected(): Issue? = (tree.lastSelectedPathComponent as? DefaultMutableTreeNode)?.userObject as? Issue

    /** Rebuilds the tree and returns how many issues it shows (a group counts its members). */
    fun refresh(staleStatuses: List<StaleStatus>): Int {
        val graphService = project.service<ProvenanceGraphService>()
        val graph = graphService.graph()
        val issues = buildList {
            graphService.problems.forEach { p -> add(Issue.ManifestProblem(p.path?.let { "${p.message} ($it)" } ?: p.message)) }
            groupStale(staleStatuses) { graphService.producerForArtifact(it)?.id }.forEach { row ->
                add(when (row) {
                    is StaleRow.One -> Issue.Stale(row.status)
                    is StaleRow.Group -> Issue.StaleGroup(row)
                })
            }
            val knownIds = graph.producers.flatMap { it.artifacts }.map { it.id }.toSet()
            graph.bindings.filter { it.artifactId !in knownIds }.distinctBy { it.artifactId to it.manuscriptPath }.forEach { add(Issue.UnknownId(it)) }
            graph.producers.flatMap { it.artifacts }.filter { graphService.bindingsForArtifact(it.id).isEmpty() }.forEach { add(Issue.Unbound(it)) }
        }
        val root = DefaultMutableTreeNode()
        for (issue in issues) {
            val node = DefaultMutableTreeNode(issue)
            if (issue is Issue.StaleGroup) issue.group.members.forEach { node.add(DefaultMutableTreeNode(Issue.Stale(it))) }
            root.add(node)
        }
        treeModel.setRoot(root)
        treeModel.reload()

        if (!tipShown && issues.any { it is Issue.Stale || it is Issue.StaleGroup } && tree.isShowing) {
            tipShown = true
            val tip = GotItTooltip(
                "acadus.gotit.stale",
                "Double-click a result to open it in the manuscript, right-click for Explain Freshness, " +
                    "or regenerate everything stale with the play button in the header.",
                parent
            )
            if (tip.canShow()) tip.show(tree) { c, _ -> Point(c.width / 2, JBUI.scale(24)) }
        }
        return issues.sumOf { if (it is Issue.StaleGroup) it.group.members.size else 1 }
    }

    private fun open(issue: Issue?) {
        when (issue) {
            is Issue.Stale -> navigateToArtifact(project, issue.status.artifactId)
            is Issue.StaleGroup -> project.service<ProvenanceGraphService>().graph().producers
                .firstOrNull { it.id == issue.group.producerId }?.let { openProjectFile(project, it.script.ifEmpty { ".acadus/manifest.yaml" }) }
            is Issue.Unbound -> navigateToArtifact(project, issue.artifact.id)
            is Issue.UnknownId -> openProjectFile(project, issue.binding.manuscriptPath, issue.binding.startOffset)
            is Issue.ManifestProblem -> openProjectFile(project, ".acadus/manifest.yaml")
            null -> {}
        }
    }

    private fun showPopup(e: MouseEvent) {
        if (!e.isPopupTrigger) return
        val path = tree.getPathForLocation(e.x, e.y) ?: return
        tree.selectionPath = path
        val issue = selected()
        val producerId = when (issue) {
            is Issue.Stale -> project.service<ProvenanceGraphService>().producerForArtifact(issue.status.artifactId)?.id
            is Issue.StaleGroup -> issue.group.producerId
            else -> null
        } ?: return
        JBPopupMenu().apply {
            add(menuItem(AcadusBundle.message("toolWindow.explainFreshness")) { ExplainFreshnessDialog(project, producerId).show() })
            if (issue is Issue.Stale) {
                add(menuItem(AcadusBundle.message("toolWindow.goToManuscript")) { navigateToArtifact(project, issue.status.artifactId) })
            }
            add(menuItem(AcadusBundle.message("toolWindow.propagateFromOutputs")) { PropagateFromOutputsAction.propagate(project, producerId) })
        }.show(e.component, e.x, e.y)
    }
}

// --- Runs ------------------------------------------------------------------------------------

/** U2: run history, newest first, up to 200 records. */
private class RunsPanel(private val project: Project, private val parent: Disposable) : JPanel(BorderLayout()) {

    private var records: List<RunRecord> = emptyList()
    /** The run id of each row of [records]: the record's `run_id`, or the file name for a record that has none. */
    private var runIds: List<String> = emptyList()
    private var failureTipShown = false

    private val tableModel = object : AbstractTableModel() {
        val cols = listOf("Producer", "Started", "State", "Runner", "Target", "Detail", "Duration")
        override fun getRowCount() = records.size
        override fun getColumnCount() = cols.size
        override fun getColumnName(col: Int) = cols[col]
        override fun getValueAt(row: Int, col: Int): Any = records[row]
    }

    private val table = JBTable(tableModel).apply {
        emptyText.text = "No runs yet"
        emptyText.appendSecondaryText("Regenerating an artifact runs its producer and records the run here.", SimpleTextAttributes.GRAYED_ATTRIBUTES, null)
        setShowGrid(false)
        rowHeight = JBUI.scale(26)
    }

    init {
        val renderer = object : ColoredTableCellRenderer() {
            override fun customizeCellRenderer(table: JTable, value: Any?, selected: Boolean, hasFocus: Boolean, row: Int, column: Int) {
                val record = value as? RunRecord ?: return
                when (column) {
                    0 -> { icon = fileIcon(record.script ?: "x.py"); append(record.producerId) }
                    1 -> append(formatStarted(record.timestamp), SimpleTextAttributes.GRAYED_ATTRIBUTES)
                    2 -> when (record.state) {
                        RunState.QUEUED -> { icon = AllIcons.RunConfigurations.TestNotRan; append("queued") }
                        RunState.RUNNING -> { icon = AllIcons.Process.Step_passive; append("running") }
                        RunState.CANCELLED -> { icon = AllIcons.RunConfigurations.TestIgnored; append("cancelled") }
                        RunState.LOST -> { icon = AllIcons.RunConfigurations.TestUnknown; append("lost") }
                        RunState.FINISHED -> { icon = AllIcons.RunConfigurations.TestPassed; append("finished") }
                        else -> when {
                            record.timedOut -> { icon = AllIcons.RunConfigurations.TestError; append("timed out") }
                            record.exitCode != null -> { icon = AllIcons.RunConfigurations.TestFailed; append("failed, exit ${record.exitCode}") }
                            else -> { icon = AllIcons.RunConfigurations.TestFailed; append("failed") }
                        }
                    }
                    3 -> append(record.runner, SimpleTextAttributes.GRAYED_ATTRIBUTES)
                    4 -> append(RunRecordDisplay.targetOf(record).orEmpty(), SimpleTextAttributes.GRAYED_ATTRIBUTES)
                    5 -> append(RunRecordDisplay.detailOf(record).orEmpty(), SimpleTextAttributes.GRAYED_ATTRIBUTES)
                    6 -> append(record.durationMs?.let { String.format(Locale.ROOT, "%.1f s", it / 1000.0) }.orEmpty(), SimpleTextAttributes.GRAYED_ATTRIBUTES)
                }
            }
        }
        for (i in 0 until table.columnCount) table.columnModel.getColumn(i).cellRenderer = renderer
        add(JBScrollPane(table).apply { border = JBUI.Borders.empty() }, BorderLayout.CENTER)
        table.addMouseListener(object : MouseAdapter() {
            override fun mouseClicked(e: MouseEvent) {
                if (e.clickCount == 2) openSelectedRecord()
            }
            override fun mousePressed(e: MouseEvent) = showPopup(e)
            override fun mouseReleased(e: MouseEvent) = showPopup(e)
        })
        reload()

        project.messageBus.connect(parent).subscribe(AcadusEvents.TOPIC, object : AcadusEvents {
            override fun runsChanged() = SwingUtilities.invokeLater { reload() }
        })
        // A run in flight changes its record without anyone telling the IDE (acadus-exp writes it): re-read while one is active.
        val timer = Timer(4_000) {
            if (!table.isShowing) return@Timer
            // Parsing the records is file I/O, so the check runs off the UI thread.
            ApplicationManager.getApplication().executeOnPooledThread {
                if (project.service<io.acadus.adapters.exp.RunMonitorService>().hasActiveRecords()) reload()
            }
        }
        timer.start()
        com.intellij.openapi.util.Disposer.register(parent) { timer.stop() }
    }

    /** Reads the run records off the UI thread, then shows them; callable from any thread. */
    fun reload() {
        val basePath = project.basePath ?: return
        ApplicationManager.getApplication().executeOnPooledThread {
            val runsDir = File(basePath, ".acadus/runs")
            val loaded = runsDir.listFiles { f -> f.extension == "json" }
                ?.mapNotNull { f -> runCatching { f.nameWithoutExtension to RunRecords.parse(f.readText(), f.nameWithoutExtension) }.getOrNull() }
                ?.sortedByDescending { it.second.timestamp ?: "" }
                ?.take(200)
                .orEmpty()
            ApplicationManager.getApplication().invokeLater({ show(loaded) }, { project.isDisposed })
        }
    }

    private fun show(loaded: List<Pair<String, RunRecord>>) {
        records = loaded.map { it.second }
        runIds = loaded.map { it.second.runId ?: it.first }
        tableModel.fireTableDataChanged()

        // ONB2: the first time a failed run appears while the table is on screen.
        if (!failureTipShown && records.any { it.state == RunState.FAILED } && table.isShowing) {
            failureTipShown = true
            val tip = GotItTooltip("acadus.gotit.failedrun", "Double-click a failed run to open its error output.", parent)
            if (tip.canShow()) tip.show(table) { c, _ -> Point(c.width / 2, JBUI.scale(30)) }
        }
    }

    /** The context menu of a run: cancel and refresh (acadus-exp runs), and its export for acadus-kb. */
    private fun showPopup(e: MouseEvent) {
        if (!e.isPopupTrigger) return
        val row = table.rowAtPoint(e.point).takeIf { it >= 0 } ?: return
        table.setRowSelectionInterval(row, row)
        val runId = runIds.getOrNull(row) ?: return
        val record = records.getOrNull(row) ?: return
        val viaExp = record.runner == RunRecords.ACADUS_EXP
        val monitor = project.service<io.acadus.adapters.exp.RunMonitorService>()
        JBPopupMenu().apply {
            if (viaExp) {
                add(menuItem("Cancel Run") { runInBackground("Cancelling run") { monitor.cancel(runId) } }.apply {
                    isEnabled = record.state == RunState.QUEUED || record.state == RunState.RUNNING
                })
                add(menuItem("Refresh Status") { runInBackground("Refreshing run status") { monitor.refresh(runId) } })
                addSeparator()
            }
            add(menuItem(AcadusBundle.message("toolWindow.exportRun")) { ExportRunAction.export(project, runId) })
        }.show(e.component, e.x, e.y)
    }

    private fun runInBackground(title: String, action: () -> Unit) {
        object : com.intellij.openapi.progress.Task.Backgroundable(project, title, false) {
            override fun run(indicator: com.intellij.openapi.progress.ProgressIndicator) {
                action()
                SwingUtilities.invokeLater { reload() }
            }
        }.queue()
    }

    private fun openSelectedRecord() {
        val record = records.getOrNull(table.selectedRow) ?: return
        openRunLogFile(project, record.stderrFile ?: record.stdoutFile)
    }

    companion object {
        private val STARTED = DateTimeFormatter.ofPattern("MMM d, HH:mm", Locale.ENGLISH)

        fun formatStarted(timestamp: String?): String {
            if (timestamp.isNullOrBlank()) return ""
            return runCatching { STARTED.format(Instant.parse(timestamp).atZone(ZoneId.systemDefault())) }.getOrDefault(timestamp)
        }
    }
}

/** Opens a log file of `.acadus/runs/` by the name a record gives; stderr first is the caller's choice. False when there is none. */
internal fun openRunLogFile(project: Project, name: String?): Boolean {
    if (name.isNullOrBlank()) return false
    val runsDir = File(project.basePath ?: return false, ".acadus/runs")
    val vf = LocalFileSystem.getInstance().refreshAndFindFileByPath(File(runsDir, name).path) ?: return false
    FileEditorManager.getInstance(project).openEditor(OpenFileDescriptor(project, vf), true)
    return true
}

/** Opens the logs of run [runId] the way the Runs tab does: its stderr, else its stdout. False when the record has neither. */
internal fun openRunLogs(project: Project, runId: String): Boolean {
    val file = File(project.basePath ?: return false, ".acadus/runs/$runId.json")
    val record = runCatching { RunRecords.parse(file.readText(), runId) }.getOrNull() ?: return false
    return openRunLogFile(project, record.stderrFile ?: record.stdoutFile)
}

/** Exports one run for acadus-kb (the Runs tab's context menu) and says where the file went. */
internal object ExportRunAction {
    fun export(project: Project, runId: String) {
        object : com.intellij.openapi.progress.Task.Backgroundable(project, "Exporting run for acadus-kb", false) {
            override fun run(indicator: com.intellij.openapi.progress.ProgressIndicator) {
                try {
                    val exported = io.acadus.engine.RunExportService(project).export(runId)
                    val relative = exported.file.relativeTo(File(project.basePath ?: "")).path.replace('\\', '/')
                    AcadusNotifications.notifyRunExported(project, relative)
                } catch (e: io.acadus.engine.RunExportException) {
                    AcadusNotifications.notifyRunExportFailed(project, e.message ?: "The run could not be exported.")
                }
            }
        }.queue()
    }
}
