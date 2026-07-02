package com.jetbrains.acadus.startup

import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.startup.ProjectActivity
import com.intellij.openapi.vfs.VirtualFileManager
import com.jetbrains.acadus.engine.AcadusEvents
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.StalenessDetector
import com.jetbrains.acadus.settings.AcadusProjectSettings
import java.io.File

class AcadusStartupActivity : ProjectActivity {

    override suspend fun execute(project: Project) {
        val graphService = project.service<ProvenanceGraphService>()
        graphService.rebuild()

        val detector = project.service<StalenessDetector>()
        detector.recomputeAll()
        val stale = detector.allStale()

        project.messageBus.syncPublisher(AcadusEvents.TOPIC).graphRebuilt()
        if (stale.isNotEmpty()) {
            project.messageBus.syncPublisher(AcadusEvents.TOPIC).stalenessChanged(stale)
        }

        project.messageBus.connect().subscribe(
            VirtualFileManager.VFS_CHANGES,
            AcadusVfsListener(project)
        )

        // W4: suggest Acadus initialisation for projects that look like research repos.
        maybePromptInit(project)
    }

    /**
     * W4: Non-sticky notification when the project has Python + Markdown/LaTeX but no .acadus directory.
     * Respects the "don't ask" flag stored in AcadusProjectSettings.
     */
    private fun maybePromptInit(project: Project) {
        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        if (ps.doNotAskAboutInit) return

        val basePath = project.basePath ?: return
        val baseDir = File(basePath)
        if (File(baseDir, ".acadus").exists()) return  // already initialised

        val hasPy = baseDir.walkTopDown().maxDepth(3).any { it.extension == "py" }
        val hasMsDoc = baseDir.walkTopDown().maxDepth(3).any { it.extension == "md" || it.extension == "tex" }
        if (!hasPy || !hasMsDoc) return

        val group = runCatching {
            NotificationGroupManager.getInstance().getNotificationGroup("Acadus")
        }.getOrNull() ?: return

        val notification = group.createNotification(
            "This looks like a research project. Set up Acadus?",
            "Acadus tracks provenance between your Python scripts and your manuscript.",
            NotificationType.INFORMATION
        )
        notification.addAction(object : AnAction("Initialize…") {
            override fun actionPerformed(e: AnActionEvent) {
                notification.expire()
                com.intellij.openapi.actionSystem.ActionManager.getInstance()
                    .getAction("Acadus.InitializeProject")
                    ?.actionPerformed(e)
            }
        })
        notification.addAction(object : AnAction("Don't ask for this project") {
            override fun actionPerformed(e: AnActionEvent) {
                ps.doNotAskAboutInit = true
                notification.expire()
            }
        })
        notification.notify(project)
    }
}
