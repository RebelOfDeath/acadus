package com.jetbrains.acadus.ui

import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.OpenFileDescriptor
import com.intellij.openapi.options.ShowSettingsUtil
import com.intellij.openapi.project.Project
import com.intellij.openapi.util.text.StringUtil
import com.intellij.openapi.vfs.LocalFileSystem
import com.jetbrains.acadus.model.ManifestProblem
import com.jetbrains.acadus.model.PropagationResult
import com.jetbrains.acadus.settings.AcadusConfigurable

object AcadusNotifications {

    fun notifyRunFailure(project: Project, result: PropagationResult) {
        val group = NotificationGroupManager.getInstance().getNotificationGroup("Acadus") ?: return
        val producerId = result.producerId
        val executed = result.executed
        val stderrFile = result.stderrFilePath
        val (title, type) = when {
            result.notRunReason != null -> "$producerId was not run" to NotificationType.WARNING
            executed.cancelled -> "$producerId was cancelled" to NotificationType.INFORMATION
            executed.timedOut -> "$producerId timed out after ${executed.durationMs / 1000} s" to NotificationType.ERROR
            else -> "$producerId failed (exit ${executed.exitCode})" to NotificationType.ERROR
        }
        val content = when {
            result.notRunReason != null -> result.notRunReason
            executed.timedOut -> "Raise the execution timeout in Settings > Tools > Acadus if the script needs longer."
            stderrFile != null -> "See stderr for details"
            else -> ""
        }
        val notification = group.createNotification(title, content, type)
        if (stderrFile != null) {
            notification.addAction(object : AnAction("Open stderr") {
                override fun actionPerformed(e: AnActionEvent) {
                    val file = LocalFileSystem.getInstance().findFileByPath(stderrFile) ?: return
                    FileEditorManager.getInstance(project).openTextEditor(
                        OpenFileDescriptor(project, file), true
                    )
                }
            })
        }
        notification.notify(project)
    }

    fun notifyRunSuccess(project: Project, producerCount: Int, artifactCount: Int, rewriteCount: Int, rewriteAttempts: Int = 0) {
        val group = NotificationGroupManager.getInstance().getNotificationGroup("Acadus") ?: return
        val parts = buildList {
            add("Regenerated $producerCount producer${if (producerCount != 1) "s" else ""}")
            add("$artifactCount artifact${if (artifactCount != 1) "s" else ""} updated")
            when {
                // Distinguishes "the AI backend ran and had nothing to change" from "it never ran
                // at all" -- both looked identical before, which made a misconfigured backend
                // indistinguishable from a correctly-working one that just had no wording to fix.
                rewriteCount > 0 -> add("$rewriteCount rewrite${if (rewriteCount != 1) "s" else ""} proposed")
                rewriteAttempts > 0 -> add(
                    "AI rewrite checked $rewriteAttempts passage${if (rewriteAttempts != 1) "s" else ""}, no wording change needed"
                )
            }
        }
        group.createNotification(parts.joinToString(", "), NotificationType.INFORMATION)
            .notify(project)
    }

    /** Problems [com.jetbrains.acadus.engine.ProvenanceGraphService.rebuild] found in the manifest, run records, or manuscript. */
    fun notifyGraphProblems(project: Project, problems: List<ManifestProblem>) {
        val group = NotificationGroupManager.getInstance().getNotificationGroup("Acadus") ?: return
        val shown = problems.take(MAX_LISTED_PROBLEMS)
        val body = buildString {
            append(shown.joinToString("<br>") { StringUtil.escapeXmlEntities(it.message) })
            if (problems.size > shown.size) append("<br>and ${problems.size - shown.size} more")
        }
        val notification = group.createNotification(
            "Acadus found ${problems.size} problem${if (problems.size != 1) "s" else ""} in the project setup",
            body,
            NotificationType.WARNING
        )
        val firstFile = problems.firstNotNullOfOrNull { it.path }
        if (firstFile != null) {
            notification.addAction(object : AnAction("Open ${firstFile.substringAfterLast('/')}") {
                override fun actionPerformed(e: AnActionEvent) {
                    val file = LocalFileSystem.getInstance().findFileByPath(firstFile) ?: return
                    FileEditorManager.getInstance(project).openTextEditor(OpenFileDescriptor(project, file), true)
                }
            })
        }
        notification.notify(project)
    }

    private const val MAX_LISTED_PROBLEMS = 5

    fun notifyRewriteSkipped(project: Project, reason: String) {
        val group = NotificationGroupManager.getInstance().getNotificationGroup("Acadus") ?: return
        group.createNotification("Rewrite skipped: $reason", NotificationType.WARNING)
            .notify(project)
    }

    fun notifyAiDegraded(project: Project, reason: String) {
        val group = NotificationGroupManager.getInstance().getNotificationGroup("Acadus") ?: return
        val notification = group.createNotification(
            "Acadus AI rewrite degraded to substitution",
            reason,
            NotificationType.WARNING
        )
        notification.addAction(object : AnAction("Open Acadus Settings") {
            override fun actionPerformed(e: AnActionEvent) {
                ShowSettingsUtil.getInstance()
                    .showSettingsDialog(project, AcadusConfigurable::class.java)
            }
        })
        notification.notify(project)
    }

    fun notifyRunExported(project: Project, path: String) {
        val group = NotificationGroupManager.getInstance().getNotificationGroup("Acadus") ?: return
        group.createNotification("Run exported for acadus-kb", path, NotificationType.INFORMATION).notify(project)
    }

    fun notifyRunExportFailed(project: Project, reason: String) {
        val group = NotificationGroupManager.getInstance().getNotificationGroup("Acadus") ?: return
        group.createNotification("Run not exported", reason, NotificationType.WARNING).notify(project)
    }
}
