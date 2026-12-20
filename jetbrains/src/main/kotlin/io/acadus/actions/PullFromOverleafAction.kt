package io.acadus.actions

import com.intellij.icons.AllIcons
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.ui.Messages
import io.acadus.AcadusBundle
import io.acadus.adapters.OverleafSyncAdapter
import io.acadus.engine.ProvenanceGraphService
import io.acadus.ui.OverleafConflictFlow

class PullFromOverleafAction : AnAction(AcadusBundle.message("action.pullFromOverleaf"), "", AllIcons.Vcs.Fetch) {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val adapter = project.service<OverleafSyncAdapter>()
        if (!adapter.isConfigured()) {
            Messages.showWarningDialog(project, "Connect to Overleaf first (Tools > Acadus).", "Acadus")
            return
        }

        object : Task.Backgroundable(project, AcadusBundle.message("action.pullFromOverleaf"), true) {
            override fun run(indicator: ProgressIndicator) {
                val result = adapter.pull(indicator)
                ApplicationManager.getApplication().invokeLater {
                    OverleafConflictFlow.run(project, result)
                    if (result.success) {
                        project.service<ProvenanceGraphService>().rebuild()
                    }
                }
            }
        }.queue()
    }
}
