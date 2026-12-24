package io.acadus.actions

import com.intellij.icons.AllIcons
import com.intellij.notification.NotificationType
import com.intellij.openapi.actionSystem.ActionPlaces
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.VfsUtilCore
import io.acadus.AcadusBundle
import io.acadus.engine.AcadusProjectDetector
import io.acadus.engine.rules.TextCheckReport
import io.acadus.engine.rules.TextCheckService
import io.acadus.ui.AcadusNotifications
import io.acadus.ui.TextCheckReview
import java.io.File

/**
 * Check Text: a model reads the manuscript for claims that a rule can keep true. From the editor's popup menu it
 * reads that `.tex` file, from the Tools menu the whole manuscript.
 */
class CheckTextAction : AnAction() {

    init {
        templatePresentation.icon = AllIcons.General.InspectionsEye
    }

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        val project = e.project
        val acadus = project?.basePath?.let { AcadusProjectDetector.isEnabled(File(it)) } == true
        if (e.place == ActionPlaces.EDITOR_POPUP) e.presentation.isEnabledAndVisible = acadus && texFile(e) != null
        else e.presentation.isEnabled = acadus
    }

    private fun texFile(e: AnActionEvent) =
        e.getData(CommonDataKeys.VIRTUAL_FILE)?.takeIf { it.extension?.lowercase() == "tex" }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val editorFile = if (e.place == ActionPlaces.EDITOR_POPUP) texFile(e) else null
        val file = editorFile?.let { vf -> project.guessProjectDir()?.let { VfsUtilCore.getRelativePath(vf, it) } }
        check(project, file)
    }

    companion object {
        fun check(project: Project, file: String?) {
            TextCheckReview.task(project) { indicator ->
                val report = project.service<TextCheckService>().check(file, indicator)
                indicator.checkCanceled()
                ApplicationManager.getApplication().invokeLater({ show(project, report) }, project.disposed)
            }
        }

        /** What went wrong or that nothing was found, then the findings. */
        internal fun show(project: Project, report: TextCheckReport) {
            if (report.failures.isNotEmpty()) {
                AcadusNotifications.notifyTextCheckFailed(
                    project, report.failures.joinToString("\n"), AcadusBundle.message("textCheck.unread")
                )
            } else if (report.findings.isEmpty()) {
                val message = AcadusBundle.message(if (report.paragraphs == 0) "textCheck.noParagraph" else "textCheck.nothingNew")
                AcadusNotifications.notifyTextCheck(project, message, NotificationType.INFORMATION)
            }
            if (report.findings.isNotEmpty()) TextCheckReview.review(project, report.findings)
        }
    }
}
