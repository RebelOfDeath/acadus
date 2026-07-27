package com.jetbrains.acadus.ui

import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import javax.swing.JComponent

/**
 * Standalone dialog wrapper around [PartialAcceptDiffPanel] — used by Overleaf pull conflict
 * resolution. Template migration embeds the same panel directly inside
 * [TemplateMigrationReviewDialog] instead, alongside its own compile-status/summary chrome.
 */
class PartialAcceptDiffDialog(
    private val project: Project,
    private val candidates: List<DiffCandidate>
) : DialogWrapper(project, true) {

    private lateinit var panel: PartialAcceptDiffPanel

    init {
        title = "Acadus: Review Changes"
        setOKButtonText("Apply Selected Changes")
        setCancelButtonText("Discard")
        init()
    }

    override fun createCenterPanel(): JComponent {
        panel = PartialAcceptDiffPanel(project, candidates, disposable)
        return panel.component
    }

    /** Valid only after [showAndGet] returns true. See [PartialAcceptDiffPanel.results]. */
    fun results(): Map<String, String?> = panel.results()
}
