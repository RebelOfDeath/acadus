package com.jetbrains.acadus.ui

import com.intellij.openapi.components.service
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.OpenFileDescriptor
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.wm.ToolWindow
import com.intellij.openapi.wm.ToolWindowFactory
import com.intellij.ui.components.JBLabel
import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBScrollPane
import com.intellij.ui.content.ContentFactory
import com.intellij.ui.treeStructure.Tree
import com.jetbrains.acadus.AcadusBundle
import com.jetbrains.acadus.engine.AcadusEvents
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.StalenessDetector
import com.jetbrains.acadus.model.StaleReason
import com.jetbrains.acadus.model.StaleStatus
import java.awt.BorderLayout
import java.awt.event.MouseAdapter
import java.awt.event.MouseEvent
import javax.swing.*
import javax.swing.tree.DefaultMutableTreeNode
import javax.swing.tree.DefaultTreeModel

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
    private val staleList = JBList(staleListModel)

    init {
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
            add(JBLabel(AcadusBundle.message("toolWindow.runs")), BorderLayout.NORTH)
        }
        tabbedPane.addTab(AcadusBundle.message("toolWindow.runs"), runsPanel)

        add(tabbedPane, BorderLayout.CENTER)

        tree.addMouseListener(object : MouseAdapter() {
            override fun mouseClicked(e: MouseEvent) {
                if (e.clickCount == 2) {
                    navigateToSelected()
                }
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
            val producerNode = DefaultMutableTreeNode("${producer.id}: ${producer.script}")

            val inputsNode = DefaultMutableTreeNode("Inputs")
            for (input in producer.inputs) {
                inputsNode.add(DefaultMutableTreeNode(input))
            }
            if (inputsNode.childCount > 0) producerNode.add(inputsNode)

            val artifactsNode = DefaultMutableTreeNode("Artifacts")
            for (artifact in producer.artifacts) {
                val label = "${artifact.id} (${artifact.kind.name.lowercase()}) → ${artifact.path}"
                val artifactNode = DefaultMutableTreeNode(label)

                val bindings = graphService.bindingsForArtifact(artifact.id)
                for (binding in bindings) {
                    artifactNode.add(DefaultMutableTreeNode("→ ${binding.manuscriptPath}"))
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
        val node = tree.lastSelectedPathComponent as? DefaultMutableTreeNode ?: return
        val text = node.userObject as? String ?: return

        val basePath = project.basePath ?: return
        val file = LocalFileSystem.getInstance().findFileByPath("$basePath/$text") ?: return
        FileEditorManager.getInstance(project).openTextEditor(
            OpenFileDescriptor(project, file), true
        )
    }

    private fun expandAll() {
        var row = 0
        while (row < tree.rowCount) {
            tree.expandRow(row)
            row++
        }
    }
}
