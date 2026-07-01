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
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.content.ContentFactory
import com.intellij.ui.treeStructure.Tree
import com.jetbrains.acadus.AcadusBundle
import com.jetbrains.acadus.engine.AcadusEvents
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.StalenessDetector
import com.jetbrains.acadus.model.*
import java.awt.BorderLayout
import java.awt.event.MouseAdapter
import java.awt.event.MouseEvent
import javax.swing.*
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
                SwingUtilities.invokeLater { panel.refresh() }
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

    init {
        // Toolbar with Regenerate All and Reindex actions.
        val am = ActionManager.getInstance()
        val toolbarGroup = DefaultActionGroup().apply {
            am.getAction("Acadus.RegenerateAllStale")?.let { add(it) }
            am.getAction("Acadus.ReindexProject")?.let { add(it) }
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

        val runsPanel = JPanel(BorderLayout()).apply {
            add(JLabel(AcadusBundle.message("toolWindow.runs")), BorderLayout.NORTH)
        }
        tabbedPane.addTab(AcadusBundle.message("toolWindow.runs"), runsPanel)

        add(tabbedPane, BorderLayout.CENTER)

        tree.addMouseListener(object : MouseAdapter() {
            override fun mouseClicked(e: MouseEvent) {
                if (e.clickCount == 2) navigateToSelected()
            }
        })

        refresh()
    }

    fun refresh() {
        refreshTree()
        refreshStaleList()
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

        if (stale.isEmpty()) {
            staleListModel.addElement("All artifacts are fresh")
        } else {
            for (status in stale) {
                val reasonText = when (status.reason) {
                    StaleReason.INPUT_CHANGED -> AcadusBundle.message("stale.inputChanged")
                    StaleReason.OUTPUT_MISSING -> AcadusBundle.message("stale.outputMissing")
                    StaleReason.NEVER_PRODUCED -> AcadusBundle.message("stale.neverProduced")
                    StaleReason.VALUE_MISMATCH -> AcadusBundle.message("stale.valueMismatch")
                    StaleReason.NONE -> ""
                }
                staleListModel.addElement("${status.artifactId}: $reasonText")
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
}
