package com.jetbrains.acadus.ui

import com.intellij.notification.NotificationAction
import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.progress.ProcessCanceledException
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.Messages
import com.jetbrains.acadus.trajectory.DiscussResultInfo
import com.jetbrains.acadus.trajectory.DiscussResultService
import com.jetbrains.acadus.trajectory.ResultFacts
import com.jetbrains.acadus.ui.kb.KnowledgeBaseTab

/**
 * "Discuss this result": starts a session in the knowledge base about a result that was just recorded, opens it in
 * the knowledge base tab, and, only when the person says yes, sends the result as the first turn (which calls a model).
 */
object DiscussResultFlow {

    const val ACTION_TEXT = "Discuss this result"

    /** Asks the person whether to spend on a first turn; a test replaces it. */
    @Volatile
    var confirm: (Project, String) -> Boolean = { project, text ->
        var yes = false
        ApplicationManager.getApplication().invokeAndWait {
            yes = Messages.showYesNoDialog(project, text, "Send the result as a turn", "Send", "Not now", Messages.getWarningIcon()) == Messages.YES
        }
        yes
    }

    /** Opens a knowledge base page (the session) in its tab; a test replaces it. */
    @Volatile
    var openRoute: (Project, String) -> Unit = { project, route -> KnowledgeBaseTab.open(project, route) }

    /** Tells the person a result was recorded and offers [ACTION_TEXT]. Safe from any thread. */
    fun offer(project: Project, message: String, facts: ResultFacts, type: NotificationType = NotificationType.INFORMATION) {
        val notification = NotificationGroupManager.getInstance().getNotificationGroup("Acadus")
            ?.createNotification("Result recorded", message, type) ?: return
        if (type != NotificationType.ERROR) {
            notification.addAction(NotificationAction.createSimpleExpiring(ACTION_TEXT) { discuss(project, facts) })
        }
        notification.notify(project)
    }

    /** The whole flow, on background tasks. */
    fun discuss(project: Project, facts: ResultFacts) {
        val service = DiscussResultService.getInstance(project)
        service.problem()?.let { return notify(project, it, NotificationType.WARNING) }
        object : Task.Backgroundable(project, "Starting a session about ${facts.resultId}", true) {
            override fun run(indicator: ProgressIndicator) {
                val started = try {
                    service.start(facts, indicator)
                } catch (e: ProcessCanceledException) {
                    throw e
                } catch (e: Exception) {
                    return notify(project, e.message ?: e.toString(), NotificationType.ERROR)
                }
                ApplicationManager.getApplication().invokeLater({ started.route?.let { openRoute(project, it) } }, project.disposed)
                if (started.seeded) return notify(project, started.message)
                offerSeed(project, started, indicator)
            }
        }.queue()
    }

    private fun offerSeed(project: Project, started: DiscussResultInfo, indicator: ProgressIndicator) {
        val service = DiscussResultService.getInstance(project)
        val session = started.sessionId ?: return
        val estimate = service.estimate(session, started.seedText, indicator)
        if (!confirm(project, DiscussResultService.confirmationText(started.resultId, estimate))) {
            return notify(project, "Started session $session without the result in it. Nothing was sent.")
        }
        val sent = try {
            service.sendSeed(session, started.seedText, indicator)
        } catch (e: ProcessCanceledException) {
            throw e
        } catch (e: Exception) {
            return notify(project, e.message ?: e.toString(), NotificationType.ERROR)
        }
        if (sent.ok) {
            notify(project, "Sent the result as the first turn of $session.")
            ApplicationManager.getApplication().invokeLater({ started.route?.let { openRoute(project, it) } }, project.disposed)
        } else notify(project, "The turn was not sent: ${sent.failureMessage()}", NotificationType.ERROR)
    }

    private fun notify(project: Project, content: String, type: NotificationType = NotificationType.INFORMATION) {
        NotificationGroupManager.getInstance().getNotificationGroup("Acadus")?.createNotification("Discuss a result", content, type)?.notify(project)
    }
}
