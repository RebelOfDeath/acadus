package io.acadus.ui

import com.intellij.notification.NotificationType
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProcessCanceledException
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.Project
import io.acadus.AcadusBundle
import io.acadus.engine.rules.LocatedRule
import io.acadus.engine.rules.RuleStoreException
import io.acadus.engine.rules.SuggestedWording
import io.acadus.engine.rules.WordingService
import io.acadus.model.ProposedRewrite

/** Has a model reword the sentences whose rule is broken, and shows each proposal. TypeScript: `run/rewriteFlow.ts`. */
object WordingFlow {

    /**
     * Ask for wording for the broken rules that [select] picks, on a background task, and review each proposal.
     * [done] runs on a background thread when that is over, after a failure too.
     */
    fun suggest(project: Project, select: (LocatedRule) -> Boolean = { true }, done: () -> Unit = {}) {
        object : Task.Backgroundable(project, AcadusBundle.message("textWording.task"), true) {
            override fun run(indicator: ProgressIndicator) {
                val outcome = try {
                    project.service<WordingService>().suggest(indicator, select)
                } catch (e: ProcessCanceledException) {
                    throw e
                } catch (e: Exception) {
                    AcadusNotifications.notifyWording(
                        project, AcadusBundle.message("textWording.failed"), e.message.orEmpty(), NotificationType.ERROR
                    )
                    done()
                    return
                }
                ApplicationManager.getApplication().invokeLater({
                    report(project, outcome)
                    acceptRules(project, RewriteApprovalFlow.approve(project, outcome.rewrites).approved, done)
                }, project.disposed)
            }
        }.queue()
    }

    /** What came out that no dialog shows. */
    internal fun report(project: Project, outcome: SuggestedWording) {
        if (outcome.calls == 0) {
            AcadusNotifications.notifyWording(
                project, AcadusBundle.message("textWording.task"), AcadusBundle.message("textWording.allHold"),
                NotificationType.INFORMATION
            )
        } else if (outcome.failures.isNotEmpty()) {
            val count = outcome.failures.size
            val title = if (count == 1) AcadusBundle.message("textWording.none.one")
            else AcadusBundle.message("textWording.none.many", count)
            AcadusNotifications.notifyWording(project, title, outcome.failures.joinToString("\n"), NotificationType.WARNING)
        }
    }

    /**
     * Record the rules of the approved rewrites as accepted, since the person saw them with their sentences. Then
     * [done] runs, on the same background thread.
     */
    fun acceptRules(project: Project, approved: List<ProposedRewrite>, done: () -> Unit = {}) {
        object : Task.Backgroundable(project, AcadusBundle.message("textWording.task"), false) {
            override fun run(indicator: ProgressIndicator) {
                try {
                    approved.forEach { project.service<WordingService>().acceptRulesOf(it) }
                } catch (e: RuleStoreException) {
                    AcadusNotifications.notifyRulesNotAccepted(project, e.message.orEmpty())
                }
                done()
            }
        }.queue()
    }
}
