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
                val report = adapter.checkCitations("", indicator)

                com.intellij.openapi.application.ApplicationManager.getApplication().invokeLater {
                    val message = if (report.unresolved.isEmpty()) {
                        "All ${report.checked} citations resolved successfully." +
                            if (report.warnings.isNotEmpty()) "\n\nWarnings:\n" + report.warnings.joinToString("\n") { "  ! $it" } else ""
                    } else {
                        // N10: use structured details when available, else fall back to raw keys
                        val lines = if (report.unresolvedDetails.isNotEmpty()) {
                            report.unresolvedDetails.joinToString("\n") { "  - ${it.key}: ${it.reason}" }
                        } else {
                            report.unresolved.joinToString("\n") { "  - $it" }
                        }
                        "Checked ${report.checked} citations.\n" +
                        "Unresolved (${report.unresolved.size}):\n$lines"
                    }
                    Messages.showInfoMessage(project, message, AcadusBundle.message("action.checkCitations"))
                }
            }
        }.queue()
    }
}
