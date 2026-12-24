package io.acadus.actions

import com.intellij.codeInsight.daemon.DaemonCodeAnalyzer
import com.intellij.icons.AllIcons
import com.intellij.notification.NotificationAction
import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.ide.CopyPasteManager
import com.intellij.openapi.progress.ProcessCanceledException
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.popup.JBPopupFactory
import com.intellij.ui.SimpleListCellRenderer
import io.acadus.AcadusBundle
import io.acadus.adapters.kb.AcadusKbCli
import io.acadus.adapters.kb.SubmissionReport
import io.acadus.adapters.kb.SubmissionVenues
import io.acadus.engine.kb.KnowledgeBaseException
import io.acadus.engine.kb.KnowledgeBaseService
import io.acadus.engine.kb.SubmissionCheck
import io.acadus.engine.kb.SubmissionFindings
import io.acadus.ui.SubmissionReportDialog
import java.awt.datatransfer.StringSelection

/**
 * Checks the manuscript against a venue's rules: choose the venue (the one whose style the manuscript loads is
 * selected), compile when the PDF is out of date, and read one report of findings with links to their lines.
 */
class CheckSubmissionAction : AnAction(AcadusBundle.message("action.checkSubmission"), "", AllIcons.Actions.Checked) {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabled = e.project?.basePath != null
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        background(project, { _ ->
            val kb = KnowledgeBaseService.getInstance(project)
            kb.submitCheckProblem()?.let { throw KnowledgeBaseException(it) }
            kb.submissionVenues(SubmissionCheck.root(project) ?: throw KnowledgeBaseException(SubmissionCheck.NO_ROOT))
        }) { chooseVenue(project, it) }
    }

    private fun chooseVenue(project: Project, venues: SubmissionVenues) {
        JBPopupFactory.getInstance().createPopupChooserBuilder(venues.venues)
            .setTitle("Venue to Check Against")
            .setRenderer(SimpleListCellRenderer.create("") {
                it.name + (if (it.id == venues.guess) " (the manuscript's style)" else "") + (if (it.old) " (may be old)" else "")
            })
            .apply { venues.venues.firstOrNull { it.id == venues.guess }?.let { setSelectedValue(it, true) } }
            .setItemChosenCallback { venue -> check(project, venue.id) }
            .createPopup()
            .showCenteredInCurrentWindow(project)
    }

    private fun check(project: Project, venue: String) {
        background(project, { indicator ->
            SubmissionCheck.run(project, venue, indicator = indicator).also { SubmissionFindings.getInstance(project).set(it) }
        }) { show(project, it) }
    }

    private fun <T : Any> background(project: Project, work: (ProgressIndicator) -> T, then: (T) -> Unit) {
        object : Task.Backgroundable(project, AcadusBundle.message("action.checkSubmission"), true) {
            override fun run(indicator: ProgressIndicator) {
                val outcome = runCatching { work(indicator) }
                ApplicationManager.getApplication().invokeLater({
                    outcome.fold(then) { if (it !is ProcessCanceledException) showFailure(project, it) }
                }, project.disposed)
            }
        }.queue()
    }

    private fun show(project: Project, report: SubmissionReport) {
        DaemonCodeAnalyzer.getInstance(project).restart()
        val type = if (report.findings.isEmpty()) NotificationType.INFORMATION else NotificationType.WARNING
        notification(project, report.summary(), type)
            ?.addAction(NotificationAction.createSimple("Show Report") { SubmissionReportDialog(project, report).show() })
            ?.notify(project)
        SubmissionReportDialog(project, report).show()
    }

    private fun notification(project: Project, content: String, type: NotificationType) =
        NotificationGroupManager.getInstance().getNotificationGroup("Acadus")
            ?.createNotification(AcadusBundle.message("action.checkSubmission"), content, type)

    private fun showFailure(project: Project, error: Throwable) {
        val message = error.message ?: error.toString()
        val note = notification(project, message, NotificationType.ERROR) ?: return
        if (error is KnowledgeBaseException && AcadusKbCli.INSTALL_COMMAND in message) {
            note.addAction(NotificationAction.createSimpleExpiring("Copy Install Command") {
                CopyPasteManager.getInstance().setContents(StringSelection(AcadusKbCli.INSTALL_COMMAND))
            })
        }
        note.notify(project)
    }
}
