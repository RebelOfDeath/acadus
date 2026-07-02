package com.jetbrains.acadus.startup

import com.intellij.ide.plugins.PluginManagerCore
import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.components.service
import com.intellij.openapi.extensions.PluginId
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

        // Suggest TeXiFy if the project has .tex files but TeXiFy is not installed.
        maybeSuggestTexify(project)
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

    /**
     * If the project has .tex files and TeXiFy IDEA is not installed, show a one-time
     * suggestion. TeXiFy adds gutter markers, inspections, and inlay hints in .tex editors;
     * the PDF preview and SyncTeX work without it.
     *
     * We suggest but never require — Acadus is fully functional for Markdown-only workflows.
     */
    private fun maybeSuggestTexify(project: Project) {
        val texifyId = PluginId.getId("nl.rubensten.texifyidea")
        if (PluginManagerCore.isPluginInstalled(texifyId)) return

        val ps = AcadusProjectSettings.getInstance(project).state
        if (ps.texifySuggestionDismissed) return

        val basePath = project.basePath ?: return
        val hasTexFiles = File(basePath).walkTopDown().maxDepth(4).any { it.extension == "tex" }
        if (!hasTexFiles) return

        val group = runCatching {
            NotificationGroupManager.getInstance().getNotificationGroup("Acadus")
        }.getOrNull() ?: return

        val notification = group.createNotification(
            "Install TeXiFy IDEA for full LaTeX support",
            "TeXiFy adds gutter markers, inspections, and value hints in .tex editors. The PDF preview works without it.",
            NotificationType.INFORMATION
        )
        notification.addAction(object : AnAction("Install TeXiFy IDEA") {
            override fun actionPerformed(e: AnActionEvent) {
                notification.expire()
                com.intellij.ide.BrowserUtil.browse("https://plugins.jetbrains.com/plugin/9473-texify-idea")
            }
        })
        notification.addAction(object : AnAction("Don't show again") {
            override fun actionPerformed(e: AnActionEvent) {
                ps.texifySuggestionDismissed = true
                notification.expire()
            }
        })
        notification.notify(project)
    }
}
