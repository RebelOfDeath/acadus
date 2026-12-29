package io.acadus.ui

import io.acadus.AcadusBundle
import com.intellij.openapi.project.guessProjectDir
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
import io.acadus.adapters.exp.AcadusExpCli
import io.acadus.adapters.exp.AcadusExpInstaller
import io.acadus.adapters.exp.ExpRunSummary
import io.acadus.model.ExecutionResult
import io.acadus.model.ManifestProblem
import io.acadus.model.RunState
import io.acadus.settings.AcadusRunnerSettings
import io.acadus.settings.RunnerKind
import io.acadus.model.PropagationResult
import io.acadus.settings.AcadusConfigurable

/**
 * Holds at most one live notification of a kind: [show] does nothing while the last one it showed is
 * still on screen or in the balloon stack (not expired), so a burst of the same event shows one.
 */
class SingleNotification {
    private var current: com.intellij.notification.Notification? = null

    @Synchronized
    fun show(create: () -> com.intellij.notification.Notification?, notify: (com.intellij.notification.Notification) -> Unit): Boolean {
        current?.let { if (!it.isExpired) return false }
        val created = create() ?: return false
        current = created
        notify(created)
        return true
    }

    /** Removes the live notification, if any, once what it reported is resolved. */
    @Synchronized
    fun expire() {
        current?.expire()
        current = null
    }
}

object AcadusNotifications {

    /** One "acadus-exp is not installed" per project at a time: a regeneration used to show one per producer. */
    private val expMissing = com.intellij.openapi.util.Key.create<SingleNotification>("acadus.notification.expMissing")

    /** Why the TikZ diagram editor could not do something. */
    fun tikzError(project: Project, message: String) = plain(project, "TikZ diagram", message, NotificationType.WARNING)

    /** Why the slide editor could not do something. */
    fun slidesError(project: Project, message: String) =
        plain(project, AcadusBundle.message("slides.notification"), message, NotificationType.WARNING)

    private fun plain(project: Project, title: String, message: String, type: NotificationType) {
        val group = NotificationGroupManager.getInstance().getNotificationGroup("Acadus") ?: return
        val content = message.lines().joinToString("<br>") { StringUtil.escapeXmlEntities(it) }
        group.createNotification(title, content, type).notify(project)
    }

    /** The claims that the values contradict after a run: one line each, the first five, and a way to the first. */
    fun notifyBrokenClaims(project: Project, broken: List<io.acadus.engine.rules.LocatedRule>, suggest: () -> Unit) {
        val group = NotificationGroupManager.getInstance().getNotificationGroup("Acadus") ?: return
        val title = if (broken.size == 1) AcadusBundle.message("textRules.broken.one")
        else AcadusBundle.message("textRules.broken.many", broken.size)
        val content = broken.take(5).joinToString("<br>") { StringUtil.escapeXmlEntities("${it.file}:${it.line}  ${it.checked.comment.rule}") }
        val notification = group.createNotification(title, content, NotificationType.WARNING)
        notification.addAction(object : AnAction(AcadusBundle.message("textRules.broken.show")) {
            override fun actionPerformed(e: AnActionEvent) {
                val first = broken.first()
                val file = project.guessProjectDir()?.findFileByRelativePath(first.file) ?: return
                OpenFileDescriptor(project, file, first.line - 1, 0).navigate(true)
            }
        })
        notification.addAction(com.intellij.notification.NotificationAction.createSimpleExpiring(AcadusBundle.message("textWording.suggest")) { suggest() })
        notification.notify(project)
    }

    fun notifyWording(project: Project, title: String, content: String, type: NotificationType) {
        NotificationGroupManager.getInstance().getNotificationGroup("Acadus")
            ?.createNotification(title, StringUtil.escapeXmlEntities(content).replace("\n", "<br>"), type)
            ?.notify(project)
    }

    fun notifyRulesNotAccepted(project: Project, reason: String) {
        NotificationGroupManager.getInstance().getNotificationGroup("Acadus")
            ?.createNotification(AcadusBundle.message("textRules.notAccepted"), StringUtil.escapeXmlEntities(reason), NotificationType.ERROR)
            ?.notify(project)
    }

    fun notifyTextCheck(project: Project, message: String, type: NotificationType) {
        NotificationGroupManager.getInstance().getNotificationGroup("Acadus")
            ?.createNotification(AcadusBundle.message("action.checkText"), StringUtil.escapeXmlEntities(message), type)
            ?.notify(project)
    }

    fun notifyTextCheckFailed(project: Project, reason: String, title: String = AcadusBundle.message("textCheck.failed")) {
        NotificationGroupManager.getInstance().getNotificationGroup("Acadus")
            ?.createNotification(title, StringUtil.escapeXmlEntities(reason).replace("\n", "<br>"), NotificationType.ERROR)
            ?.notify(project)
    }

    /** One line per claim, the first five, escaped for a notification. */
    private fun listed(claims: List<io.acadus.engine.rules.TextFinding>): String {
        val lines = claims.take(5).map { StringUtil.escapeXmlEntities("${it.file}:${it.line}  ${it.claim}") }
        val more = claims.size - lines.size
        return (if (more > 0) lines + "and $more more" else lines).joinToString("<br>")
    }

    /** Claims that the model calls false and that no rule can state. Show opens the first. */
    fun notifyClaimsDoubted(project: Project, claims: List<io.acadus.engine.rules.TextFinding>, dismiss: () -> Unit) {
        val group = NotificationGroupManager.getInstance().getNotificationGroup("Acadus") ?: return
        val title = if (claims.size == 1) AcadusBundle.message("textCheck.doubted.one")
        else AcadusBundle.message("textCheck.doubted.many", claims.size)
        val notification = group.createNotification(title, listed(claims), NotificationType.WARNING)
        notification.addAction(object : AnAction(AcadusBundle.message("textRules.broken.show")) {
            override fun actionPerformed(e: AnActionEvent) {
                val first = claims.first()
                val file = project.guessProjectDir()?.findFileByRelativePath(first.file) ?: return
                OpenFileDescriptor(project, file, first.line - 1, 0).navigate(true)
            }
        })
        notification.addAction(com.intellij.notification.NotificationAction.createSimpleExpiring(AcadusBundle.message("textCheck.dismiss")) { dismiss() })
        notification.notify(project)
    }

    /** Check Text on save found something new. */
    fun notifyRulesProposed(project: Project, findings: List<io.acadus.engine.rules.TextFinding>, review: () -> Unit) {
        val group = NotificationGroupManager.getInstance().getNotificationGroup("Acadus") ?: return
        val title = if (findings.size == 1) AcadusBundle.message("textCheck.proposed.one")
        else AcadusBundle.message("textCheck.proposed.many", findings.size)
        val notification = group.createNotification(title, listed(findings), NotificationType.INFORMATION)
        notification.addAction(com.intellij.notification.NotificationAction.createSimpleExpiring(AcadusBundle.message("textCheck.review")) { review() })
        notification.notify(project)
    }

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

    fun notifyRunSuccess(
        project: Project, producerCount: Int, artifactCount: Int, rewriteCount: Int,
        rewriteAttempts: Int = 0, approvedCount: Int = 0, rewriteFailures: Int = 0
    ) {
        val group = NotificationGroupManager.getInstance().getNotificationGroup("Acadus") ?: return
        val type = if (rewriteFailures > 0) NotificationType.WARNING else NotificationType.INFORMATION
        group.createNotification(runSummary(producerCount, artifactCount, rewriteCount, rewriteAttempts, approvedCount, rewriteFailures), type)
            .notify(project)
    }

    /**
     * The one line that ends a regeneration. It tells three cases apart that used to read the same: a model
     * that found nothing to change ([rewriteAttempts] without proposals), a model call that failed
     * ([rewriteFailures], the values were substituted), and no model at all (neither is mentioned).
     */
    internal fun runSummary(
        producerCount: Int, artifactCount: Int, rewriteCount: Int,
        rewriteAttempts: Int = 0, approvedCount: Int = 0, rewriteFailures: Int = 0
    ): String {
        val parts = buildList {
            add("Regenerated ${plural(producerCount, "producer")}")
            add("${plural(artifactCount, "result")} updated")
            when {
                rewriteCount > 0 -> add("${approvedCount} of ${plural(rewriteCount, "proposed rewrite")} approved")
                rewriteAttempts > 0 -> add("no wording change needed in ${plural(rewriteAttempts, "passage")}")
            }
            if (rewriteFailures > 0) {
                add("the AI rewrite failed for ${plural(rewriteFailures, "passage")}, which keep their wording")
            }
        }
        return parts.joinToString(", ") + "."
    }

    fun notifyProjectInitialized(project: Project, created: Int, skipped: Int) {
        val group = NotificationGroupManager.getInstance().getNotificationGroup("Acadus") ?: return
        group.createNotification("Acadus is set up in this project", initializedSummary(created, skipped), NotificationType.INFORMATION)
            .notify(project)
    }

    internal fun initializedSummary(created: Int, skipped: Int): String = when {
        created == 0 && skipped == 0 -> "Nothing needed to be created."
        skipped == 0 -> "Created ${plural(created, "file")} and folders. Register a producer next, from a script's context menu or the Overview."
        else -> "Created ${plural(created, "file")} and folders, and left ${plural(skipped, "existing file")} unchanged."
    }

    private fun plural(n: Int, noun: String) = "$n $noun" + if (n == 1) "" else "s"

    /** Problems [io.acadus.engine.ProvenanceGraphService.rebuild] found in the manifest, run records, or manuscript. */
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
        val holder = synchronized(expMissing) {
            project.getUserData(expMissing) ?: SingleNotification().also { project.putUserData(expMissing, it) }
        }
        holder.show({
            val notification = group.createNotification(
                "acadus-exp is not installed",
                "The runner is set to acadus-exp, and the plugin found no acadus-exp executable (PATH, ~/.local/bin, the project's .venv/bin), so nothing was run.",
                NotificationType.ERROR
            )
            notification.addAction(object : AnAction("Install") {
                override fun actionPerformed(e: AnActionEvent) {
                    notification.expire()
                    installAcadusExp(project)
                }
            })
            notification.addAction(object : AnAction("Use built-in runner") {
                override fun actionPerformed(e: AnActionEvent) {
                    notification.expire()
                    useBuiltInRunner(project)
                }
            })
            notification.addAction(object : AnAction("Settings") {
                override fun actionPerformed(e: AnActionEvent) {
                    ShowSettingsUtil.getInstance().showSettingsDialog(project, AcadusConfigurable::class.java)
                }
            })
            notification
        }, { it.notify(project) })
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
                    io.acadus.actions.PropagateFromOutputsAction.propagate(project, producerId)
                }
            })
        }
        notification.notify(project)
    }
}
