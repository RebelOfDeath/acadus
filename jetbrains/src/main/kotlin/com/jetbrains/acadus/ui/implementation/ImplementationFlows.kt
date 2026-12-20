package com.jetbrains.acadus.ui.implementation

import com.intellij.notification.NotificationAction
import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.progress.ProcessCanceledException
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.Messages
import com.intellij.openapi.ui.popup.JBPopupFactory
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.ui.SimpleListCellRenderer
import com.jetbrains.acadus.engine.kb.KnowledgeBaseService
import com.jetbrains.acadus.implementation.FeedbackService
import com.jetbrains.acadus.implementation.GitWork
import com.jetbrains.acadus.implementation.ImplementationException
import com.jetbrains.acadus.implementation.ImplementationOutcome
import com.jetbrains.acadus.implementation.ImplementationRecord
import com.jetbrains.acadus.implementation.ImplementationService
import com.jetbrains.acadus.implementation.Plan
import com.jetbrains.acadus.implementation.PlanService
import com.jetbrains.acadus.implementation.PlanStatus
import java.io.File

/** The dialogs, tasks, and notifications around plans and implementations. Every long step is a cancellable background task. */
object ImplementationFlows {

    private const val TITLE = "Acadus implementation"
    private val offered = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()

    fun notify(project: Project, content: String, type: NotificationType = NotificationType.INFORMATION, configure: (com.intellij.notification.Notification) -> Unit = {}) {
        val group = NotificationGroupManager.getInstance().getNotificationGroup("Acadus") ?: return
        group.createNotification(TITLE, content, type).also(configure).notify(project)
    }

    private fun <T> background(project: Project, title: String, work: (ProgressIndicator) -> T, done: (T) -> Unit) {
        object : Task.Backgroundable(project, title, true) {
            override fun run(indicator: ProgressIndicator) {
                val result = runCatching { work(indicator) }
                ApplicationManager.getApplication().invokeLater({
                    result.fold(onSuccess = done, onFailure = { e ->
                        if (e !is ProcessCanceledException) notify(project, e.message ?: e.toString(), NotificationType.ERROR)
                    })
                }, project.disposed)
            }
        }.queue()
    }

    fun openPlan(project: Project, plan: Plan) {
        val file = LocalFileSystem.getInstance().refreshAndFindFileByIoFile(Plan.file(File(project.basePath!!), plan.id)) ?: return
        FileEditorManager.getInstance(project).openFile(file, true)
    }

    /** Asks the person for an idea from the knowledge base, then plans it. [ideaId] skips the question. */
    fun planFromIdea(project: Project, ideaId: String? = null) {
        if (ideaId != null) return startPlanning(project, ideaId)
        background(project, "Listing ideas", { KnowledgeBaseService.getInstance(project).ideas(indicator = it) }) { ideas ->
            if (ideas.isEmpty()) {
                Messages.showInfoMessage(project, "The knowledge base has no ideas yet. Record one with `acadus-kb ideation new` or in the Ideas view.", TITLE)
                return@background
            }
            JBPopupFactory.getInstance().createPopupChooserBuilder(ideas)
                .setTitle("Plan from idea")
                .setRenderer(SimpleListCellRenderer.create("") { "${it.title.ifBlank { it.id }}  (${it.type}, ${it.status}, v${it.version})" })
                .setItemChosenCallback { startPlanning(project, it.id) }
                .createPopup().showCenteredInCurrentWindow(project)
        }
    }

    private fun startPlanning(project: Project, ideaId: String) {
        background(project, "Planning $ideaId", { PlanService.getInstance(project).planFromIdea(ideaId, it) }) { plan ->
            openPlan(project, plan)
            notify(project, "Drafted plan ${plan.id} for ${plan.idea.short}. Edit it, then approve it.")
        }
    }

    fun approve(project: Project, planId: String, onDone: () -> Unit = {}) {
        val service = PlanService.getInstance(project)
        val plan = runCatching { service.load(planId) }.getOrElse { return notify(project, it.message.orEmpty(), NotificationType.ERROR) }
        val who = System.getProperty("user.name") ?: "unknown"
        val ok = Messages.showYesNoDialog(
            project, "Approve plan ${plan.id} for ${plan.idea.short}, as $who?\nAn agent will build exactly what it says.", "Approve plan", Messages.getQuestionIcon()
        ) == Messages.YES
        if (!ok) return
        try {
            service.approve(planId, who)
            notify(project, "Plan $planId is approved. Use Implement plan to start the agent.")
            onDone()
        } catch (e: ImplementationException) {
            notify(project, e.message.orEmpty(), NotificationType.ERROR)
        }
    }

    /** Plans with [status] (any plan that has an implementation when null), chosen by the person when several fit. */
    fun choosePlan(project: Project, status: PlanStatus?, title: String, onChosen: (Plan) -> Unit) {
        val service = ImplementationService.getInstance(project)
        val plans = PlanService.getInstance(project).list().filter { if (status != null) it.status == status else service.findRecord(it.id) != null }
        if (plans.isEmpty()) return notify(project, "There is no ${status?.wire ?: "implemented or started"} plan in .acadus/plans/.", NotificationType.WARNING)
        if (plans.size == 1) return onChosen(plans.first())
        JBPopupFactory.getInstance().createPopupChooserBuilder(plans)
            .setTitle(title)
            .setRenderer(SimpleListCellRenderer.create("") { "${it.id}  ${it.title}" })
            .setItemChosenCallback(onChosen)
            .createPopup().showCenteredInCurrentWindow(project)
    }

    fun implement(project: Project, plan: Plan) {
        val service = ImplementationService.getInstance(project)
        val settings = com.jetbrains.acadus.settings.AcadusSettings.getInstance().state
        val git = GitWork(File(project.basePath!!))
        val planCommitted = runCatching { git.isCommittedUnchanged(".acadus/plans/${plan.id}.md") }.getOrDefault(false)
        val message = buildString {
            append("Start an agent on plan ${plan.id}?\n\n")
            append("Branch: ${service.branchName(plan.id)}\nWorktree: ${service.worktreePath(plan.id).path}\n")
            append("Limits: ${settings.implementTimeoutMinutes} minutes, ${settings.implementMaxCostUsd} USD (where the engine can enforce it).\n")
            append("The agent works only in the worktree, never pushes or merges, and you review the diff afterwards.")
            if (!planCommitted) append("\n\nThe plan file is not committed. Acadus will commit it first so the branch has it.")
        }
        if (Messages.showYesNoDialog(project, message, "Implement plan", Messages.getQuestionIcon()) != Messages.YES) return
        background(project, "Implementing ${plan.id}", { indicator ->
            indicator.text = "Preparing the branch and worktree"
            val prepared = service.prepare(plan.id, commitPlan = !planCommitted)
            indicator.text = "The agent is working on ${plan.id}"
            service.execute(prepared, indicator)
        }) { outcome -> showOutcome(project, plan, outcome) }
    }

    private fun showOutcome(project: Project, plan: Plan, outcome: ImplementationOutcome) {
        val rec = outcome.record
        val failedChecks = rec.checks.filter { it.status != "passed" }
        val type = if (outcome.done) NotificationType.INFORMATION else NotificationType.WARNING
        val text = when (rec.state) {
            ImplementationRecord.ABANDONED -> "Implementation ${rec.id} was cancelled and marked abandoned. The worktree is at ${outcome.worktree.path}."
            ImplementationRecord.DONE -> "Implementation ${rec.id} is done: all checks passed on branch ${rec.branch}."
            else -> "Implementation ${rec.id} failed: " + failedChecks.joinToString("; ") { "${it.check} ${it.status}${it.message?.let { m -> " (${m.take(160)})" } ?: ""}" }
        } + outcome.warnings.joinToString("") { "\n$it" }
        notify(project, text, type) { n ->
            if (rec.state != ImplementationRecord.ABANDONED) n.addAction(NotificationAction.createSimple("Review the diff") { review(project, plan.id) })
        }
        val summary = outcome.summary
        if (rec.state != ImplementationRecord.ABANDONED && summary != null) {
            val drafts = FeedbackService.getInstance(project).draft(plan, summary)
            if (drafts.isNotEmpty()) feedback(project, plan, drafts)
        }
    }

    fun feedback(project: Project, plan: Plan, drafts: List<com.jetbrains.acadus.implementation.ProposalDraft>) {
        val dialog = FeedbackDialog(project, drafts)
        if (!dialog.showAndGet()) return
        val chosen = dialog.confirmed()
        if (chosen.isEmpty()) return
        background(project, "Filing proposals", {
            val filed = FeedbackService.getInstance(project).file(chosen)
            if (filed.isNotEmpty()) ImplementationService.getInstance(project).recordSuggestions(plan.id, filed.map { it.id })
            filed
        }) { filed -> notify(project, "Filed ${filed.size} proposal(s) in the knowledge base for a person to accept or drop.") }
    }

    fun review(project: Project, planId: String) {
        val service = ImplementationService.getInstance(project)
        val found = service.findRecord(planId) ?: return notify(project, "No implementation record for plan $planId.", NotificationType.WARNING)
        val (record, dir) = found
        val git = GitWork(File(project.basePath!!))
        val tip = git.resolve(record.branch) ?: record.headCommit ?: return notify(project, "The branch ${record.branch} is gone.", NotificationType.WARNING)
        background(project, "Preparing the diff", { ReviewDiff.requests(project, dir, record.baseCommit, tip) }) { requests ->
            if (requests.isEmpty()) notify(project, "The branch has no changes against its base commit.", NotificationType.WARNING)
            else com.intellij.diff.DiffManager.getInstance().showDiff(project, com.intellij.diff.chains.SimpleDiffRequestChain(requests), com.intellij.diff.DiffDialogHints.DEFAULT)
        }
    }

    fun markImplemented(project: Project, planId: String) {
        val service = ImplementationService.getInstance(project)
        if (!service.isMerged(planId)) {
            val ok = Messages.showYesNoDialog(
                project, "The branch of plan $planId is not merged into the current branch. Mark the plan implemented anyway?", "Mark plan implemented", Messages.getWarningIcon()
            ) == Messages.YES
            if (!ok) return
        }
        runCatching { PlanService.getInstance(project).setStatus(planId, PlanStatus.IMPLEMENTED) }
            .onSuccess { notify(project, "Plan $planId is marked implemented.") }
            .onFailure { notify(project, it.message.orEmpty(), NotificationType.ERROR) }
    }

    /** Offers "Mark plan implemented" for each approved plan whose branch has been merged. */
    fun offerMerged(project: Project) {
        if (project.isDisposed || project.basePath == null) return
        val service = ImplementationService.getInstance(project)
        val plans = PlanService.getInstance(project).list().filter { it.status == PlanStatus.APPROVED && service.findRecord(it.id) != null }
        for (plan in plans) {
            if (!offered.add(plan.id)) continue
            if (runCatching { service.isMerged(plan.id) }.getOrDefault(false)) {
                notify(project, "The branch of plan ${plan.id} is merged.") { n ->
                    n.addAction(NotificationAction.createSimpleExpiring("Mark plan implemented") { markImplemented(project, plan.id) })
                }
            }
        }
    }
}
