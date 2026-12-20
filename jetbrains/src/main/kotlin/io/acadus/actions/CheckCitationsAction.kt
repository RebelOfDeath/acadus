package io.acadus.actions

import com.intellij.icons.AllIcons
import com.intellij.notification.NotificationAction
import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.fileEditor.OpenFileDescriptor
import com.intellij.openapi.ide.CopyPasteManager
import com.intellij.openapi.progress.ProcessCanceledException
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.popup.JBPopupFactory
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.ui.SimpleListCellRenderer
import io.acadus.AcadusBundle
import io.acadus.adapters.kb.AcadusKbCli
import io.acadus.adapters.kb.CiteCheckReport
import io.acadus.adapters.kb.CiteEntry
import io.acadus.engine.kb.CitationCheck
import io.acadus.engine.kb.KnowledgeBaseException
import java.awt.datatransfer.StringSelection
import java.io.File

/**
 * Checks the manuscript's bibliography with `acadus-kb cite-check`: every entry is looked up in Crossref,
 * OpenAlex and arXiv, and a notification says how many are verified, differ from the record found, or were not found.
 * Entries with problems are listed, and choosing one opens the `.bib` file at that entry.
 */
class CheckCitationsAction : AnAction(AcadusBundle.message("action.checkCitations"), "", AllIcons.Actions.Checked) {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabled = e.project?.basePath != null
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        object : Task.Backgroundable(project, AcadusBundle.message("action.checkCitations"), true) {
            override fun run(indicator: ProgressIndicator) {
                indicator.text = "Looking up the bibliography entries..."
                val outcome = runCatching { CitationCheck.run(project, indicator = indicator) }
                ApplicationManager.getApplication().invokeLater({
                    outcome.fold(
                        onSuccess = { (bib, report) -> showReport(project, bib, report) },
                        onFailure = { if (it !is ProcessCanceledException) showFailure(project, it) }
                    )
                }, project.disposed)
            }
        }.queue()
    }

    companion object {
        private fun notification(project: Project, content: String, type: NotificationType) =
            NotificationGroupManager.getInstance().getNotificationGroup("Acadus")
                ?.createNotification(AcadusBundle.message("action.checkCitations"), content, type)

        internal fun showReport(project: Project, bib: File, report: CiteCheckReport) {
            val problems = report.problems
            val note = notification(project, "${report.summary()} (${bib.name})", if (problems.isEmpty()) NotificationType.INFORMATION else NotificationType.WARNING)
                ?: return
            if (problems.isNotEmpty()) {
                note.addAction(NotificationAction.createSimple("Show Problems") { showProblems(project, bib, problems) })
            }
            note.notify(project)
            if (problems.isNotEmpty()) showProblems(project, bib, problems)
        }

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

        /** A list of the entries with problems; choosing one opens the `.bib` file at the line of that entry. */
        internal fun showProblems(project: Project, bib: File, problems: List<CiteEntry>) {
            val text = runCatching { bib.readText() }.getOrDefault("")
            JBPopupFactory.getInstance().createPopupChooserBuilder(problems)
                .setTitle("Citation Problems")
                .setRenderer(SimpleListCellRenderer.create("") { it.describe() })
                .setItemChosenCallback { entry ->
                    val file = LocalFileSystem.getInstance().refreshAndFindFileByIoFile(bib) ?: return@setItemChosenCallback
                    val line = (CitationCheck.lineOf(text, entry.key) ?: 1) - 1
                    OpenFileDescriptor(project, file, line, 0).navigate(true)
                }
                .createPopup()
                .showCenteredInCurrentWindow(project)
        }
    }
}
