package com.jetbrains.acadus.ui

import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.progress.ProcessCanceledException
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.Messages
import com.intellij.openapi.util.Key
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.wm.ToolWindowManager
import com.intellij.ui.content.ContentFactory
import com.intellij.util.ui.UIUtil
import com.jetbrains.acadus.settings.AcadusWebHelpProvider
import com.jetbrains.acadus.trajectory.NavTarget
import com.jetbrains.acadus.trajectory.Trajectory
import com.jetbrains.acadus.trajectory.TrajectoryService
import com.jetbrains.acadus.ui.implementation.ReviewDiff
import com.jetbrains.acadus.ui.kb.KnowledgeBaseTab
import java.io.File

/** Opens what a [NavTarget] names: a knowledge base page, a file, an experiment, a run's logs, a commit range. */
object TrajectoryNavigator {

    fun open(project: Project, target: NavTarget) {
        when (target) {
            is NavTarget.KbRoute -> KnowledgeBaseTab.open(project, target.route)
            is NavTarget.ProjectFile -> openFile(project, target.path)
            is NavTarget.Experiment -> showExperiment(project, target.id)
            is NavTarget.RunLogs -> if (!openRunLogs(project, target.runId)) Messages.showInfoMessage(project, "Run ${target.runId} has no log files.", "Idea trajectory")
            is NavTarget.CommitDiff -> showDiff(project, target)
        }
    }

    private fun openFile(project: Project, path: String) {
        val file = File(project.basePath ?: return, path)
        val vf = LocalFileSystem.getInstance().refreshAndFindFileByIoFile(file)
        if (vf == null) notify(project, "${file.name} is not in the project.", NotificationType.WARNING) else FileEditorManager.getInstance(project).openFile(vf, true)
    }

    private fun showExperiment(project: Project, id: String) {
        val toolWindow = ToolWindowManager.getInstance(project).getToolWindow(TOOL_WINDOW) ?: return
        toolWindow.show {
            val content = toolWindow.contentManager.findContent("Experiments") ?: return@show
            toolWindow.contentManager.setSelectedContent(content)
            val panel = UIUtil.findComponentOfType(content.component, ExperimentsPanel::class.java)
            if (panel?.select(id) != true) notify(project, "Experiment $id is not in the Experiments tab (it needs the acadus-exp runner).", NotificationType.WARNING)
        }
    }

    private fun showDiff(project: Project, target: NavTarget.CommitDiff) {
        val repo = File(project.basePath ?: return)
        object : Task.Backgroundable(project, "Preparing the diff", true) {
            override fun run(indicator: ProgressIndicator) {
                val requests = runCatching { ReviewDiff.requests(project, repo, target.base, target.head) }.getOrNull()
                ApplicationManager.getApplication().invokeLater({
                    if (requests.isNullOrEmpty()) notify(project, "No changes, or the commits are not in this repository: ${target.base.take(7)}..${target.head.take(7)}.", NotificationType.WARNING)
                    else com.intellij.diff.DiffManager.getInstance().showDiff(project, com.intellij.diff.chains.SimpleDiffRequestChain(requests), com.intellij.diff.DiffDialogHints.DEFAULT)
                }, project.disposed)
            }
        }.queue()
    }

    const val TOOL_WINDOW = "Acadus"

    fun notify(project: Project, content: String, type: NotificationType = NotificationType.INFORMATION) {
        NotificationGroupManager.getInstance().getNotificationGroup("Acadus")?.createNotification("Idea trajectory", content, type)?.notify(project)
    }
}

/** The Trajectory tab of the Acadus tool window: one closeable tab per idea, replaced when the same idea is opened again. */
object TrajectoryTab {

    private val IDEA_ID = Key.create<String>("acadus.trajectory.idea")

    /** Loads the trajectory of [ideaId] in the background (acadus-kb and the project's files) and shows it. */
    fun open(project: Project, ideaId: String) {
        object : Task.Backgroundable(project, "Reading the trajectory of $ideaId", true) {
            override fun run(indicator: ProgressIndicator) {
                val result = runCatching { TrajectoryService.getInstance(project).load(ideaId, indicator) }
                ApplicationManager.getApplication().invokeLater({
                    result.fold(onSuccess = { show(project, it) }, onFailure = { e ->
                        if (e !is ProcessCanceledException) TrajectoryNavigator.notify(project, e.message ?: e.toString(), NotificationType.WARNING)
                    })
                }, project.disposed)
            }
        }.queue()
    }

    fun show(project: Project, trajectory: Trajectory) {
        val toolWindow = ToolWindowManager.getInstance(project).getToolWindow(TrajectoryNavigator.TOOL_WINDOW) ?: return
        val manager = toolWindow.contentManager
        val panel = TrajectoryPanel(project, trajectory, onReload = { open(project, trajectory.ideaId) })
        val name = "Trajectory: " + trajectory.ideaId.removePrefix("idea-").take(28)
        manager.contents.firstOrNull { it.getUserData(IDEA_ID) == trajectory.ideaId }?.let { manager.removeContent(it, true) }
        val content = ContentFactory.getInstance().createContent(panel, name, false).apply {
            isCloseable = true
            putUserData(IDEA_ID, trajectory.ideaId)
            putUserData(HELP_TOPIC, AcadusWebHelpProvider.TOPIC_IDEATION)
        }
        manager.addContent(content)
        manager.setSelectedContent(content)
        toolWindow.show()
    }
}
