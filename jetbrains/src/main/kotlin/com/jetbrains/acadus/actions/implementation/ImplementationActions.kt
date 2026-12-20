package com.jetbrains.acadus.actions.implementation

import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.project.DumbAwareAction
import com.jetbrains.acadus.engine.AcadusProjectDetector
import com.jetbrains.acadus.implementation.ImplementationService
import com.jetbrains.acadus.implementation.PlanStatus
import com.jetbrains.acadus.ui.implementation.ImplementationFlows
import java.io.File

abstract class ImplementationAction : DumbAwareAction() {
    override fun getActionUpdateThread() = ActionUpdateThread.BGT
    override fun update(e: AnActionEvent) {
        val project = e.project
        e.presentation.isEnabledAndVisible = project != null && project.basePath?.let { AcadusProjectDetector.isEnabled(File(it)) } == true
    }
}

/** Tools > Acadus > Plan from idea: pick an idea from the knowledge base. The knowledge base tab has its own button for the idea on screen. */
class PlanFromIdeaAction : ImplementationAction() {
    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        ImplementationFlows.planFromIdea(project)
    }
}

class ApprovePlanAction : ImplementationAction() {
    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val fromFile = e.getData(com.intellij.openapi.actionSystem.CommonDataKeys.VIRTUAL_FILE)?.takeIf { it.parent?.path?.endsWith(".acadus/plans") == true }?.nameWithoutExtension
        if (fromFile != null) ImplementationFlows.approve(project, fromFile)
        else ImplementationFlows.choosePlan(project, PlanStatus.DRAFT, "Approve plan") { ImplementationFlows.approve(project, it.id) }
    }
}

class ImplementPlanAction : ImplementationAction() {
    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        ImplementationFlows.choosePlan(project, PlanStatus.APPROVED, "Implement plan") { ImplementationFlows.implement(project, it) }
    }
}

class ReviewImplementationAction : ImplementationAction() {
    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        ImplementationFlows.choosePlan(project, null, "Review implementation") { ImplementationFlows.review(project, it.id) }
    }
}

class MarkPlanImplementedAction : ImplementationAction() {
    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        ImplementationFlows.choosePlan(project, PlanStatus.APPROVED, "Mark plan implemented") { ImplementationFlows.markImplemented(project, it.id) }
    }
}
