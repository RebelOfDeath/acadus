package io.acadus.actions

import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.Project
import io.acadus.AcadusBundle
import io.acadus.engine.AcadusProjectDetector
import io.acadus.engine.rules.LocatedRule
import io.acadus.engine.rules.RuleReport
import io.acadus.engine.rules.RuleState
import io.acadus.engine.rules.RuleStoreException
import io.acadus.engine.rules.TextRuleService
import io.acadus.ui.AcadusNotifications
import io.acadus.ui.ReviewTextRulesDialog
import java.io.File

/** Shows the text rules that are new or whose sentence changed, so that the person can accept them. */
class ReviewTextRulesAction : AnAction() {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabled = e.project?.basePath?.let { AcadusProjectDetector.isEnabled(File(it)) } == true
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        object : Task.Backgroundable(project, AcadusBundle.message("action.reviewTextRules"), true) {
            override fun run(indicator: ProgressIndicator) {
                val report = project.service<TextRuleService>().check()
                ApplicationManager.getApplication().invokeLater({ review(project, report) }, project.disposed)
            }
        }.queue()
    }

    private fun review(project: Project, report: RuleReport) {
        val waiting = report.rules.filter { it.checked.state == RuleState.NEEDS_REVIEW }
        if (waiting.isEmpty()) {
            val message = AcadusBundle.message(if (report.rules.isEmpty()) "textRules.review.none" else "textRules.review.allReviewed")
            NotificationGroupManager.getInstance().getNotificationGroup("Acadus")
                ?.createNotification(AcadusBundle.message("action.reviewTextRules"), message, NotificationType.INFORMATION)
                ?.notify(project)
            return
        }
        val dialog = ReviewTextRulesDialog(project, waiting)
        if (dialog.showAndGet()) accept(project, dialog.chosen)
    }

    private fun accept(project: Project, chosen: List<LocatedRule>) {
        if (chosen.isEmpty()) return
        object : Task.Backgroundable(project, AcadusBundle.message("action.reviewTextRules"), false) {
            override fun run(indicator: ProgressIndicator) {
                try {
                    project.service<TextRuleService>().accept { rule ->
                        chosen.any { it.file == rule.file && it.line == rule.line && it.entry == rule.entry }
                    }
                } catch (e: RuleStoreException) {
                    AcadusNotifications.notifyRulesNotAccepted(project, e.message.orEmpty())
                }
            }
        }.queue()
    }
}
