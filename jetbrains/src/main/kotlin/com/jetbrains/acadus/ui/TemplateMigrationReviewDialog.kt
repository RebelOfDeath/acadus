package com.jetbrains.acadus.ui

import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.ui.components.JBLabel
import com.intellij.ui.components.JBScrollPane
import com.jetbrains.acadus.engine.DirDiffUtil
import com.jetbrains.acadus.engine.TemplateMigrationService
import java.awt.BorderLayout
import java.awt.Dimension
import javax.swing.BorderFactory
import javax.swing.JComponent
import javax.swing.JPanel
import javax.swing.JTextArea

/**
 * Review step for a [TemplateMigrationService.MigrationPreview]. The venue's class/style files
 * (`infraChanges`) are applied automatically regardless of this dialog's outcome — they're a
 * deterministic, correct consequence of the template choice itself, not something to partially
 * accept per file. Only content files Claude Code could have touched (`contentCandidates`, in
 * practice `main.tex`) go through [PartialAcceptDiffPanel]'s per-hunk review.
 */
class TemplateMigrationReviewDialog(
    private val project: Project,
    private val preview: TemplateMigrationService.MigrationPreview,
    private val contentCandidates: List<DiffCandidate>,
    private val infraChanges: List<DirDiffUtil.Change>
) : DialogWrapper(project, true) {

    private lateinit var diffPanel: PartialAcceptDiffPanel

    init {
        title = "Acadus: Review Template Migration"
        setOKButtonText("Apply Selected Changes")
        setCancelButtonText("Discard")
        init()
    }

    /** Valid only after [showAndGet] returns true. */
    fun results(): Map<String, String?> = diffPanel.results()

    override fun createCenterPanel(): JComponent {
        val root = JPanel(BorderLayout())
        root.preferredSize = Dimension(950, 640)

        val statusText = buildString {
            append(
                if (preview.compileSucceeded) "✓ Migrated manuscript compiles successfully. "
                else "⚠ Migrated manuscript did NOT compile cleanly — review before applying. "
            )
            preview.compileErrorSummary?.let { append(it) }
        }
        val statusLabel = JBLabel(statusText)
        statusLabel.border = BorderFactory.createEmptyBorder(4, 8, 4, 8)

        val infraLabel = JBLabel(
            if (infraChanges.isEmpty()) "No venue infrastructure files changed."
            else "Also applying automatically (venue class/style files): " +
                infraChanges.joinToString(", ") { change ->
                    val prefix = when (change) {
                        is DirDiffUtil.Change.Added -> "+"
                        is DirDiffUtil.Change.Removed -> "-"
                        is DirDiffUtil.Change.Modified -> "~"
                    }
                    "$prefix ${change.path}"
                }
        )
        infraLabel.border = BorderFactory.createEmptyBorder(0, 8, 4, 8)

        val header = JPanel()
        header.layout = javax.swing.BoxLayout(header, javax.swing.BoxLayout.Y_AXIS)
        header.add(statusLabel)
        header.add(infraLabel)
        root.add(header, BorderLayout.NORTH)

        diffPanel = PartialAcceptDiffPanel(project, contentCandidates, disposable)
        root.add(diffPanel.component, BorderLayout.CENTER)

        val summaryArea = JTextArea(preview.claudeSummary, 4, 0).apply {
            isEditable = false
            lineWrap = true
            wrapStyleWord = true
        }
        root.add(JBScrollPane(summaryArea), BorderLayout.SOUTH)

        return root
    }
}
