package com.jetbrains.acadus.actions

import com.intellij.icons.AllIcons
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.jetbrains.acadus.AcadusBundle
import com.jetbrains.acadus.engine.PropagationService
import com.jetbrains.acadus.ui.RewriteApprovalFlow

class RegenerateAllStaleAction : AnAction(AcadusBundle.message("action.regenerateAll"), "", AllIcons.Actions.Execute) {
    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val propagation = project.service<PropagationService>()

        object : Task.Backgroundable(project, AcadusBundle.message("action.regenerateAll"), true) {
            override fun run(indicator: ProgressIndicator) {
                val results = propagation.regenerateAllStale(indicator)
                ApplicationManager.getApplication().invokeLater {
                    RewriteApprovalFlow.run(project, results)
                }
            }
        }.queue()
    }
}
