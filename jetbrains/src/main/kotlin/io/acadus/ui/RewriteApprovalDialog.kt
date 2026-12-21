package io.acadus.ui

import com.intellij.diff.DiffContentFactory
import com.intellij.diff.DiffManager
import com.intellij.diff.requests.SimpleDiffRequest
import com.intellij.diff.tools.util.base.TextDiffSettingsHolder
import com.intellij.diff.util.DiffUserDataKeys
import com.intellij.openapi.fileTypes.FileTypeManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.ui.components.JBLabel
import com.intellij.util.ui.JBUI
import io.acadus.AcadusBundle
import io.acadus.model.ProposedRewrite
import java.awt.BorderLayout
import java.awt.event.ActionEvent
import javax.swing.Action
import javax.swing.JComponent
import javax.swing.JPanel

/**
 * Asks to approve one proposed rewrite of a passage. The header says which value changed and where,
 * and, in a series, which one this is; the diff wraps long lines so a change at the end of a LaTeX
 * line is on screen. [rejectAll] is set when the person rejects this and every rewrite after it.
 */
class RewriteApprovalDialog(
    private val project: Project,
    private val rewrite: ProposedRewrite,
    private val index: Int = 1,
    private val total: Int = 1
) : DialogWrapper(project, true) {

    var approved = false
        private set

    var rejectAll = false
        private set

    override fun getHelpId(): String = io.acadus.settings.AcadusWebHelpProvider.TOPIC_REWRITE_APPROVAL

    init {
        title = titleText(index, total)
        setOKButtonText(AcadusBundle.message("rewrite.approve"))
        setCancelButtonText(AcadusBundle.message("rewrite.reject"))
        init()
    }

    override fun getDimensionServiceKey(): String = "Acadus.RewriteApprovalDialog"

    override fun createNorthPanel(): JComponent =
        JBLabel(headerText(rewrite)).apply {
            setAllowAutoWrapping(true)
            setCopyable(true)
            border = JBUI.Borders.emptyBottom(8)
        }

    override fun createCenterPanel(): JComponent {
        val panel = JPanel(BorderLayout())
        panel.preferredSize = JBUI.size(1000, 460)

        // Soft wraps for this dialog's diff only: a LaTeX paragraph is a few long lines, and without
        // wrapping the changed words sat past the right edge of each side.
        TextDiffSettingsHolder.TextDiffSettings.getSettings(DIFF_PLACE).isUseSoftWraps = true

        val contentFactory = DiffContentFactory.getInstance()
        val fileType = FileTypeManager.getInstance().getFileTypeByFileName(rewrite.manuscriptPath.substringAfterLast('/'))
        val originalContent = contentFactory.create(project, rewrite.originalSentence, fileType)
        val proposedContent = contentFactory.create(project, rewrite.proposedSentence, fileType)

        val request = SimpleDiffRequest(
            AcadusBundle.message("rewrite.title"),
            originalContent,
            proposedContent,
            AcadusBundle.message("rewrite.original"),
            AcadusBundle.message("rewrite.proposed")
        )

        val diffPanel = DiffManager.getInstance().createRequestPanel(project, disposable, null)
        diffPanel.putContextHints(DiffUserDataKeys.PLACE, DIFF_PLACE)
        diffPanel.setRequest(request)

        panel.add(diffPanel.component, BorderLayout.CENTER)
        return panel
    }

    override fun createLeftSideActions(): Array<Action> =
        if (total - index >= 1) arrayOf(object : DialogWrapperAction(AcadusBundle.message("rewrite.rejectAll", total - index + 1)) {
            override fun doAction(e: ActionEvent?) {
                rejectAll = true
                doCancelAction()
            }
        }) else emptyArray()

    override fun doOKAction() {
        approved = true
        super.doOKAction()
    }

    override fun doCancelAction() {
        approved = false
        super.doCancelAction()
    }

    companion object {
        const val DIFF_PLACE = "Acadus.RewriteApproval"

        internal fun titleText(index: Int, total: Int): String =
            if (total > 1) AcadusBundle.message("rewrite.titleOf", index, total) else AcadusBundle.message("rewrite.title")

        /** What changed and where, for the top of the dialog. */
        internal fun headerText(rewrite: ProposedRewrite): String {
            val id = rewrite.binding.artifactId
            val change = if (rewrite.oldValue != null && rewrite.newValue != null) {
                AcadusBundle.message("rewrite.header.change", id, rewrite.oldValue, rewrite.newValue)
            } else {
                AcadusBundle.message("rewrite.header.changeUnknown", id)
            }
            return AcadusBundle.message("rewrite.header", change, rewrite.manuscriptPath)
        }
    }
}
