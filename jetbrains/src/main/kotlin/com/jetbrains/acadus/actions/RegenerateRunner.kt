package com.jetbrains.acadus.actions

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.AcadusBundle
import com.jetbrains.acadus.engine.PropagationService
import com.jetbrains.acadus.ui.RewriteApprovalFlow
import com.jetbrains.acadus.ui.TargetPicker

/**
 * Regenerate one producer from the UI: asks for a target first when acadus-exp is the runner and
 * more than one target is configured, then runs in a background task and hands the result to the
 * rewrite review. Call on the EDT.
 */
object RegenerateRunner {

    fun regenerate(project: Project, producerId: String) {
        val target = when (val choice = TargetPicker.choose(project, producerId)) {
            is TargetPicker.Choice.Cancelled -> return
            is TargetPicker.Choice.Chosen -> choice.target
        }
        val propagation = project.service<PropagationService>()
        object : Task.Backgroundable(project, AcadusBundle.message("action.regenerateElement"), true) {
            override fun run(indicator: ProgressIndicator) {
                val result = propagation.regenerateProducer(producerId, indicator, target)
                ApplicationManager.getApplication().invokeLater {
                    RewriteApprovalFlow.run(project, listOf(result))
                }
            }
        }.queue()
    }
}
