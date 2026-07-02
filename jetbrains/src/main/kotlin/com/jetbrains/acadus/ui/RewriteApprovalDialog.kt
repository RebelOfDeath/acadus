package com.jetbrains.acadus.ui

import com.intellij.diff.DiffContentFactory
import com.intellij.diff.DiffManager
import com.intellij.diff.DiffRequestPanel
import com.intellij.diff.requests.SimpleDiffRequest
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.jetbrains.acadus.AcadusBundle
import com.jetbrains.acadus.model.ProposedRewrite
import java.awt.BorderLayout
import java.awt.Dimension
import javax.swing.Action
import javax.swing.JComponent
import javax.swing.JPanel

class RewriteApprovalDialog(
    private val project: Project,
    private val rewrite: ProposedRewrite
) : DialogWrapper(project, true) {

    var approved = false
        private set

    override fun getHelpId(): String = com.jetbrains.acadus.settings.AcadusWebHelpProvider.TOPIC_REWRITE_APPROVAL

    init {
        title = AcadusBundle.message("rewrite.title")
        setOKButtonText(AcadusBundle.message("rewrite.approve"))
        setCancelButtonText(AcadusBundle.message("rewrite.reject"))
        init()
    }

    override fun createCenterPanel(): JComponent {
        val panel = JPanel(BorderLayout())
        panel.preferredSize = Dimension(700, 400)

        val contentFactory = DiffContentFactory.getInstance()
        val originalContent = contentFactory.create(rewrite.originalSentence)
        val proposedContent = contentFactory.create(rewrite.proposedSentence)

        val request = SimpleDiffRequest(
            AcadusBundle.message("rewrite.title"),
            originalContent,
            proposedContent,
            "Original",
            "Proposed"
        )

        val diffPanel = DiffManager.getInstance().createRequestPanel(project, disposable, null)
        diffPanel.setRequest(request)

        panel.add(diffPanel.component, BorderLayout.CENTER)
        return panel
    }

    override fun doOKAction() {
        approved = true
        super.doOKAction()
    }

    override fun doCancelAction() {
        approved = false
        super.doCancelAction()
    }
}
