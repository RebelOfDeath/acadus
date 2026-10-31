package com.jetbrains.acadus.ui.implementation

import com.intellij.openapi.fileEditor.FileEditor
import com.intellij.openapi.project.DumbAware
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.ui.EditorNotificationPanel
import com.intellij.ui.EditorNotificationProvider
import com.jetbrains.acadus.implementation.PlanService
import com.jetbrains.acadus.implementation.PlanStatus
import java.util.function.Function
import javax.swing.JComponent

/** A banner on `.acadus/plans/<id>.md`: approve a draft, or implement or review an approved plan. */
class PlanEditorNotification : EditorNotificationProvider, DumbAware {
    override fun collectNotificationData(project: Project, file: VirtualFile): Function<in FileEditor, out JComponent?>? {
        if (file.extension != "md" || file.parent?.path?.endsWith(".acadus/plans") != true) return null
        val plan = runCatching { PlanService.getInstance(project).load(file.nameWithoutExtension) }.getOrNull() ?: return null
        return Function { _ ->
            when (plan.status) {
                PlanStatus.DRAFT -> EditorNotificationPanel(EditorNotificationPanel.Status.Info).apply {
                    text = "Draft plan for ${plan.idea.short}. Edit it, then approve it."
                    createActionLabel("Approve plan") { ImplementationFlows.approve(project, plan.id) }
                    createActionLabel("Idea trajectory") { com.jetbrains.acadus.ui.TrajectoryTab.open(project, plan.idea.idea) }
                }
                PlanStatus.APPROVED -> EditorNotificationPanel(EditorNotificationPanel.Status.Success).apply {
                    text = "Approved plan for ${plan.idea.short}."
                    createActionLabel("Implement plan") { ImplementationFlows.implement(project, plan) }
                    createActionLabel("Review the diff") { ImplementationFlows.review(project, plan.id) }
                    createActionLabel("Mark plan implemented") { ImplementationFlows.markImplemented(project, plan.id) }
                    createActionLabel("Idea trajectory") { com.jetbrains.acadus.ui.TrajectoryTab.open(project, plan.idea.idea) }
                }
                else -> EditorNotificationPanel(EditorNotificationPanel.Status.Info).apply {
                    text = "Plan for ${plan.idea.short} (${plan.status.wire})."
                    createActionLabel("Idea trajectory") { com.jetbrains.acadus.ui.TrajectoryTab.open(project, plan.idea.idea) }
                }
            }
        }
    }
}
