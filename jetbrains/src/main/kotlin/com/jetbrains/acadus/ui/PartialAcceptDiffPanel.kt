package com.jetbrains.acadus.ui

import com.intellij.diff.DiffContentFactory
import com.intellij.diff.DiffManager
import com.intellij.diff.requests.SimpleDiffRequest
import com.intellij.openapi.Disposable
import com.intellij.openapi.editor.Document
import com.intellij.openapi.project.Project
import com.intellij.ui.components.JBLabel
import com.intellij.ui.components.JBList
import com.intellij.ui.components.JBScrollPane
import java.awt.BorderLayout
import java.awt.Component
import java.awt.Dimension
import javax.swing.BorderFactory
import javax.swing.DefaultListCellRenderer
import javax.swing.DefaultListModel
import javax.swing.JCheckBox
import javax.swing.JComponent
import javax.swing.JList
import javax.swing.JPanel
import javax.swing.JSplitPane
import javax.swing.JTextArea
import javax.swing.ListSelectionModel

/**
 * Reusable "review incoming changes, keep only what you want" UI, shared by both Overleaf pull
 * conflict resolution ([PartialAcceptDiffDialog]) and template migration
 * ([TemplateMigrationReviewDialog]). For a file that exists on both sides and differs, shows the
 * current content as an *editable* side against incoming as a read-only reference — IntelliJ's
 * own diff viewer draws per-block transfer arrows between an editable and a read-only side, so the
 * user pulls in exactly the hunks they want rather than accepting a whole file. Pure adds/deletes
 * have no meaningful hunk to merge, so those are a plain per-file checkbox.
 *
 * Not a dialog itself — embed [component] into any host and read [results] once the host is
 * approved. Nothing is written to disk here; callers persist [results] however their pipeline needs.
 */
class PartialAcceptDiffPanel(
    private val project: Project,
    private val candidates: List<DiffCandidate>,
    private val disposable: Disposable
) {
    private val editableDocuments = mutableMapOf<String, Document>()
    private val wholeFileAccept = mutableMapOf<String, Boolean>()
    private val filePanels = mutableMapOf<String, JComponent>()

    val component: JComponent by lazy { buildComponent() }

    /**
     * Final content per candidate path: unchanged value = skip, non-null = write/keep this
     * content, null = delete the file. A candidate the user never opened defaults to "no change
     * accepted" — reviewing is opt-in per file, not a hidden default-accept.
     */
    fun results(): Map<String, String?> = candidates.associate { candidate ->
        candidate.path to when {
            candidate.currentContent == null -> if (wholeFileAccept[candidate.path] == true) candidate.incomingContent else null
            candidate.incomingContent == null -> if (wholeFileAccept[candidate.path] == true) null else candidate.currentContent
            else -> editableDocuments[candidate.path]?.text ?: candidate.currentContent
        }
    }

    private fun buildComponent(): JComponent {
        val root = JPanel(BorderLayout())
        root.preferredSize = Dimension(950, 560)

        val listModel = DefaultListModel<DiffCandidate>()
        candidates.forEach { listModel.addElement(it) }
        val fileList = JBList(listModel)
        fileList.selectionMode = ListSelectionModel.SINGLE_SELECTION
        fileList.cellRenderer = object : DefaultListCellRenderer() {
            override fun getListCellRendererComponent(
                list: JList<*>?, value: Any?, index: Int, isSelected: Boolean, cellHasFocus: Boolean
            ): Component {
                val comp = super.getListCellRendererComponent(list, value, index, isSelected, cellHasFocus)
                if (value is DiffCandidate) {
                    val prefix = when {
                        value.currentContent == null -> "[+] "
                        value.incomingContent == null -> "[-] "
                        else -> "[~] "
                    }
                    text = prefix + value.path
                }
                return comp
            }
        }

        val diffContainer = JPanel(BorderLayout())
        candidates.forEach { candidate -> filePanels[candidate.path] = buildPanelFor(candidate) }

        fun showFor(candidate: DiffCandidate) {
            diffContainer.removeAll()
            diffContainer.add(filePanels.getValue(candidate.path), BorderLayout.CENTER)
            diffContainer.revalidate()
            diffContainer.repaint()
        }

        fileList.addListSelectionListener { event ->
            if (!event.valueIsAdjusting) fileList.selectedValue?.let(::showFor)
        }
        if (!listModel.isEmpty) {
            fileList.selectedIndex = 0
            showFor(listModel.get(0))
        }

        val instructions = JBLabel(
            "For modified files, use the diff viewer's own transfer arrows to pull in exactly the " +
                "hunks you want on the left (current) side — nothing outside what you pull in is applied."
        )
        instructions.border = BorderFactory.createEmptyBorder(4, 8, 4, 8)
        root.add(instructions, BorderLayout.NORTH)

        val split = JSplitPane(JSplitPane.HORIZONTAL_SPLIT, JBScrollPane(fileList), diffContainer)
        split.dividerLocation = 220
        root.add(split, BorderLayout.CENTER)

        return root
    }

    private fun buildPanelFor(candidate: DiffCandidate): JComponent = when {
        candidate.currentContent == null -> wholeFilePanel(
            candidate.path, candidate.incomingContent.orEmpty(), "Add this file"
        )
        candidate.incomingContent == null -> wholeFilePanel(
            candidate.path, candidate.currentContent.orEmpty(), "Delete this file"
        )
        else -> modifyPanel(candidate)
    }

    private fun wholeFilePanel(path: String, content: String, checkboxText: String): JComponent {
        val panel = JPanel(BorderLayout())
        val checkbox = JCheckBox(checkboxText)
        checkbox.addActionListener { wholeFileAccept[path] = checkbox.isSelected }
        wholeFileAccept[path] = false
        panel.add(checkbox, BorderLayout.NORTH)

        val textArea = JTextArea(content)
        textArea.isEditable = false
        panel.add(JBScrollPane(textArea), BorderLayout.CENTER)
        return panel
    }

    private fun modifyPanel(candidate: DiffCandidate): JComponent {
        val contentFactory = DiffContentFactory.getInstance()
        val editableContent = contentFactory.create(candidate.currentContent.orEmpty())
        editableDocuments[candidate.path] = editableContent.document
        val incomingContent = contentFactory.create(candidate.incomingContent.orEmpty())

        val request = SimpleDiffRequest(candidate.path, editableContent, incomingContent, "Current (editable)", "Incoming (reference)")
        val diffPanel = DiffManager.getInstance().createRequestPanel(project, disposable, null)
        diffPanel.setRequest(request)

        val panel = JPanel(BorderLayout())
        panel.add(diffPanel.component, BorderLayout.CENTER)
        return panel
    }
}
