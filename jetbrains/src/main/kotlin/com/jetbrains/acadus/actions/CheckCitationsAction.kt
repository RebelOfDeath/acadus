package com.jetbrains.acadus.actions

import com.intellij.icons.AllIcons
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.ui.Messages
import com.jetbrains.acadus.AcadusBundle
import com.jetbrains.acadus.adapters.ArsAdapter
import com.jetbrains.acadus.model.CitationReport

class CheckCitationsAction : AnAction(AcadusBundle.message("action.checkCitations"), "", AllIcons.Actions.Checked) {

    override fun update(e: AnActionEvent) {
        val project = e.project
        e.presentation.isEnabled = project != null &&
            project.service<ArsAdapter>().isConfigured()
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val adapter = project.service<ArsAdapter>()

        if (!adapter.isConfigured()) {
            Messages.showInfoMessage(
                project,
                AcadusBundle.message("settings.arsLicenseNotice"),
                AcadusBundle.message("action.checkCitations")
            )
            return
        }

        object : Task.Backgroundable(project, AcadusBundle.message("action.checkCitations"), true) {
            override fun run(indicator: ProgressIndicator) {
                val report = adapter.checkProjectCitations(indicator)

                com.intellij.openapi.application.ApplicationManager.getApplication().invokeLater {
                    val title = AcadusBundle.message("action.checkCitations")
                    val message = summarize(report)
                    if (report.failure != null || report.checked == 0) Messages.showWarningDialog(project, message, title)
                    else Messages.showInfoMessage(project, message, title)
                }
            }
        }.queue()
    }

    companion object {
        /**
         * A failed run and a run that checked nothing are both reported as such. They used to
         * read "All 0 citations resolved successfully."
         */
        internal fun summarize(report: CitationReport): String {
            report.failure?.let { return "The citation check did not complete.\n\n$it" }
            val warnings = if (report.warnings.isNotEmpty()) "\n\nWarnings:\n" + report.warnings.joinToString("\n") { "  ! $it" } else ""
            if (report.checked == 0 && report.unresolved.isEmpty()) {
                return "ARS finished without checking any citations. Check that the manuscript cites entries " +
                    "from its bibliography.$warnings"
            }
            if (report.unresolved.isEmpty()) return "All ${report.checked} citations resolved successfully.$warnings"

            // N10: use structured details when available, else fall back to raw keys
            val lines = if (report.unresolvedDetails.isNotEmpty()) {
                report.unresolvedDetails.joinToString("\n") { "  - ${it.key}: ${it.reason}" }
            } else {
                report.unresolved.joinToString("\n") { "  - $it" }
            }
            return "Checked ${report.checked} citations.\nUnresolved (${report.unresolved.size}):\n$lines$warnings"
        }
    }
}
