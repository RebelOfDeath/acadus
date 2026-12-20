package com.jetbrains.acadus.actions.trajectory

import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.DumbAwareAction
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.Messages
import com.intellij.openapi.ui.popup.JBPopupFactory
import com.intellij.ui.SimpleListCellRenderer
import com.jetbrains.acadus.engine.AcadusProjectDetector
import com.jetbrains.acadus.engine.kb.KnowledgeBaseService
import com.jetbrains.acadus.trajectory.TrajectoryService
import com.jetbrains.acadus.ui.TrajectoryTab
import java.io.File

private fun Project.isAcadus() = basePath?.let { AcadusProjectDetector.isEnabled(File(it)) } == true

/** Tools > Acadus > Idea trajectory: the idea of the selected plan, implementation record, or experiment file, else one the person picks. */
class ShowIdeaTrajectoryAction : DumbAwareAction() {
    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabledAndVisible = e.project?.isAcadus() == true
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val path = e.getData(CommonDataKeys.VIRTUAL_FILE)?.path
        val fromFile = path?.let { TrajectoryService.getInstance(project).ideaOfFile(it) }
        if (fromFile != null) TrajectoryTab.open(project, fromFile) else choose(project)
    }

    companion object {
        /** Lists the knowledge base's ideas; with none reachable, asks for an idea id. */
        fun choose(project: Project) {
            object : Task.Backgroundable(project, "Listing ideas", true) {
                override fun run(indicator: ProgressIndicator) {
                    val ideas = runCatching { KnowledgeBaseService.getInstance(project).ideas(indicator = indicator) }.getOrNull().orEmpty()
                    ApplicationManager.getApplication().invokeLater({
                        if (ideas.isEmpty()) {
                            Messages.showInputDialog(project, "The knowledge base lists no ideas. Idea id (the project's own files are still read):", "Idea trajectory", null)
                                ?.trim()?.takeIf { it.isNotEmpty() }?.let { TrajectoryTab.open(project, it) }
                        } else {
                            JBPopupFactory.getInstance().createPopupChooserBuilder(ideas)
                                .setTitle("Idea trajectory")
                                .setRenderer(SimpleListCellRenderer.create("") { "${it.title.ifBlank { it.id }}  (${it.type}, ${it.status}, v${it.version})" })
                                .setItemChosenCallback { TrajectoryTab.open(project, it.id) }
                                .createPopup().showCenteredInCurrentWindow(project)
                        }
                    }, project.disposed)
                }
            }.queue()
        }
    }
}

/** The same from the project view's context menu, shown only on a plan, an implementation record, or an experiment file. */
class ShowFileIdeaTrajectoryAction : DumbAwareAction() {
    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        val project = e.project
        val path = e.getData(CommonDataKeys.VIRTUAL_FILE)?.path
        e.presentation.isEnabledAndVisible = project != null && path != null && project.isAcadus() && looksRelevant(path)
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val path = e.getData(CommonDataKeys.VIRTUAL_FILE)?.path ?: return
        val idea = TrajectoryService.getInstance(project).ideaOfFile(path)
        if (idea != null) TrajectoryTab.open(project, idea) else Messages.showInfoMessage(project, "This file does not name an idea.", "Idea trajectory")
    }

    private fun looksRelevant(path: String) =
        (path.contains("/.acadus/plans/") && path.endsWith(".md")) || (path.contains("/.acadus/implementations/") && path.endsWith(".json")) ||
            (path.contains("/.acadus/experiments/") && path.endsWith(".yaml"))
}
