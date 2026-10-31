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
import com.jetbrains.acadus.adapters.exp.AcadusExpCli
import com.jetbrains.acadus.adapters.exp.AcadusExpInstaller
import com.jetbrains.acadus.adapters.exp.ExpRunSummary
import com.jetbrains.acadus.model.ExecutionResult
import com.jetbrains.acadus.model.ManifestProblem
import com.jetbrains.acadus.model.RunState
import com.jetbrains.acadus.settings.AcadusRunnerSettings
import com.jetbrains.acadus.settings.RunnerKind
import com.jetbrains.acadus.model.PropagationResult
import com.jetbrains.acadus.settings.AcadusConfigurable

object AcadusNotifications {

    fun notifyRunFailure(project: Project, result: PropagationResult) {
        val group = NotificationGroupManager.getInstance().getNotificationGroup("Acadus") ?: return
        val producerId = result.producerId
        val executed = result.executed
        if (executed.failureCode == ExecutionResult.ACADUS_EXP_MISSING) {
            notifyAcadusExpMissing(project)
            return
        }
        val stderrFile = result.stderrFilePath
        val (title, type) = when {
            result.notRunReason != null -> "$producerId was not run" to NotificationType.WARNING
            executed.cancelled -> "$producerId was cancelled" to NotificationType.INFORMATION
            executed.timedOut -> "$producerId timed out after ${executed.durationMs / 1000} s" to NotificationType.ERROR
            executed.failureCode != null && executed.runId == null -> "$producerId was not run" to NotificationType.ERROR
            else -> "$producerId failed (exit ${executed.exitCode})" to NotificationType.ERROR
        }
        val content = when {
            result.notRunReason != null -> result.notRunReason
            executed.timedOut -> "Raise the execution timeout in Settings > Tools > Acadus if the script needs longer."
            executed.failureCode != null && executed.runId == null -> executed.stderr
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

    /**
     * acadus-exp is the selected runner and cannot be found. Nothing was run. The two ways out
     * are explicit: install it, or switch this project to the built-in runner. Neither happens
     * without a click.
     */
    fun notifyAcadusExpMissing(project: Project) {
        val group = NotificationGroupManager.getInstance().getNotificationGroup("Acadus") ?: return
        val notification = group.createNotification(
            "acadus-exp is not installed",
            "The runner is set to acadus-exp, and the plugin found no acadus-exp executable (PATH, ~/.local/bin, the project's .venv/bin), so nothing was run.",
            NotificationType.ERROR
        )
        notification.addAction(object : AnAction("Install acadus-exp") {
            override fun actionPerformed(e: AnActionEvent) {
                notification.expire()
                installAcadusExp(project)
            }
        })
        notification.addAction(object : AnAction("Use the built-in runner") {
            override fun actionPerformed(e: AnActionEvent) {
                notification.expire()
                useBuiltInRunner(project)
            }
        })
        notification.addAction(object : AnAction("Open Acadus Settings") {
            override fun actionPerformed(e: AnActionEvent) {
                ShowSettingsUtil.getInstance().showSettingsDialog(project, AcadusConfigurable::class.java)
            }
        })
        notification.notify(project)
    }

    /** The one place that switches a project to the built-in runner: the missing-tool notification's action, after a click. */
    fun useBuiltInRunner(project: Project) {
        AcadusRunnerSettings.getInstance(project).state.runner = RunnerKind.BUILT_IN
        val group = NotificationGroupManager.getInstance().getNotificationGroup("Acadus") ?: return
        group.createNotification(
            "The built-in runner is selected for this project",
            "It runs Python scripts on this machine. Settings > Tools > Acadus switches back to acadus-exp.",
            NotificationType.INFORMATION
        ).notify(project)
    }

    /** Installs acadus-exp with uv in a background task, or shows the command to run when uv is missing. */
    fun installAcadusExp(project: Project) {
        val group = NotificationGroupManager.getInstance().getNotificationGroup("Acadus") ?: return
        val uv = AcadusExpInstaller.findUv()
        if (uv == null) {
            val notification = group.createNotification(
                "uv was not found",
                "Install uv (https://docs.astral.sh/uv/), then run:<br><code>${AcadusExpCli.INSTALL_COMMAND}</code>",
                NotificationType.WARNING
            )
            notification.addAction(object : AnAction("Copy command") {
                override fun actionPerformed(e: AnActionEvent) {
                    com.intellij.openapi.ide.CopyPasteManager.getInstance().setContents(java.awt.datatransfer.StringSelection(AcadusExpCli.INSTALL_COMMAND))
                }
            })
            notification.notify(project)
            return
        }
        AcadusExpInstaller.installInBackground(project, uv)
    }

    fun notifyAcadusExpInstalled(project: Project, outcome: AcadusExpInstaller.Outcome) {
        val group = NotificationGroupManager.getInstance().getNotificationGroup("Acadus") ?: return
        val tail = StringUtil.escapeXmlEntities(outcome.output.lines().takeLast(8).joinToString("\n")).replace("\n", "<br>")
        if (outcome.ok) {
            val found = AcadusExpCli.resolve(project)
            group.createNotification(
                "acadus-exp installed",
                if (found != null) "Found at ${found.path}." else "The install finished, but the plugin still does not find acadus-exp. Set its path in Settings > Tools > Acadus.",
                NotificationType.INFORMATION
            ).notify(project)
        } else {
            group.createNotification(
                "Installing acadus-exp failed",
                (if (outcome.timedOut) "uv did not finish in time.<br>" else "") + tail + "<br>Command: <code>${AcadusExpCli.INSTALL_COMMAND}</code>",
                NotificationType.ERROR
            ).notify(project)
        }
    }

    /** A run the IDE picked up again (or that nobody was waiting for) has ended. A finished run offers to propagate its outputs. */
    fun notifyResumedRunEnded(project: Project, summary: ExpRunSummary, lostContact: String?) {
        val group = NotificationGroupManager.getInstance().getNotificationGroup("Acadus") ?: return
        val id = summary.runId ?: return
        val producerId = summary.producerId
        val (title, type) = when {
            lostContact != null && !summary.isSettled -> "Lost contact with run $id" to NotificationType.WARNING
            summary.state == RunState.FINISHED -> "Run $id finished" to NotificationType.INFORMATION
            summary.state == RunState.CANCELLED -> "Run $id was cancelled" to NotificationType.INFORMATION
            summary.state == RunState.LOST -> "Run $id is lost" to NotificationType.WARNING
            else -> "Run $id failed" + (summary.exitCode?.let { " (exit $it)" } ?: "") to NotificationType.ERROR
        }
        val content = when {
            lostContact != null && !summary.isSettled -> "$lostContact. The run was left as it is; Refresh status in the Runs tab shows where it stands."
            summary.state == RunState.FINISHED && producerId != null -> "Its outputs are in the project. Propagate them to update the manuscript."
            summary.state == RunState.LOST -> "Its job is gone without a result."
            else -> summary.reason.orEmpty()
        }
        val notification = group.createNotification(title, content, type)
        if (summary.state == RunState.FINISHED && producerId != null) {
            notification.addAction(object : AnAction("Propagate from Current Outputs") {
                override fun actionPerformed(e: AnActionEvent) {
                    notification.expire()
                    com.jetbrains.acadus.actions.PropagateFromOutputsAction.propagate(project, producerId)
                }
            })
        }
        notification.notify(project)
    }
}
