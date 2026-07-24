package com.jetbrains.acadus.actions

import com.intellij.icons.AllIcons
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.ui.Messages
import com.jetbrains.acadus.AcadusBundle
import com.jetbrains.acadus.adapters.OverleafSyncAdapter
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.ui.OverleafConflictFlow

class PushToOverleafAction : AnAction(AcadusBundle.message("action.pushToOverleaf"), "", AllIcons.Vcs.Push) {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val adapter = project.service<OverleafSyncAdapter>()
        if (!adapter.isConfigured()) {
            Messages.showWarningDialog(project, "Connect to Overleaf first (Tools > Acadus).", "Acadus")
            return
        }

        object : Task.Backgroundable(project, AcadusBundle.message("action.pushToOverleaf"), true) {
            override fun run(indicator: ProgressIndicator) {
                // push() aborts without pushing anything while conflicts remain, so re-run it after
                // each round of user resolution — otherwise a single conflicting file would silently
                // block the push forever, since the user's resolution never gets sent to the remote.
                var result = adapter.push(indicator)
                var attempts = 0
                while (result.success && result.conflicts.isNotEmpty() && attempts < MAX_CONFLICT_RETRIES) {
                    attempts++
                    ApplicationManager.getApplication().invokeAndWait {
                        OverleafConflictFlow.resolveConflicts(project, result.conflicts)
                    }
                    result = adapter.push(indicator)
                }
                ApplicationManager.getApplication().invokeLater {
                    if (!result.success) {
                        OverleafConflictFlow.showError(project, result)
                    } else {
                        OverleafConflictFlow.showSummary(project, result)
                        project.service<ProvenanceGraphService>().rebuild()
                    }
                }
            }
        }.queue()
    }

    private companion object {
        const val MAX_CONFLICT_RETRIES = 5
    }
}
