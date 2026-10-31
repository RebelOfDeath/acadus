package com.jetbrains.acadus.mcp

import com.intellij.mcpserver.McpToolset
import com.intellij.mcpserver.annotations.McpDescription
import com.intellij.mcpserver.annotations.McpTool
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.engine.kb.KnowledgeBaseException
import com.jetbrains.acadus.implementation.FeedbackService
import com.jetbrains.acadus.implementation.GitWork
import com.jetbrains.acadus.implementation.ImplementationException
import com.jetbrains.acadus.implementation.ImplementationRecord
import com.jetbrains.acadus.implementation.ImplementationService
import com.jetbrains.acadus.implementation.Plan
import com.jetbrains.acadus.implementation.PlanService
import com.jetbrains.acadus.implementation.PlanStatus
import kotlinx.serialization.Serializable
import java.io.File

@Serializable
data class SmokeInfo(val producer: String, val target: String?, val params: Map<String, String>)

@Serializable
data class PlanInfo(
    val id: String,
    /** Project-relative path of the plan file. */
    val path: String,
    val idea: String,
    val ideaVersion: Int,
    val status: String,
    val title: String,
    val approvedBy: String?,
    val smoke: SmokeInfo,
    val acceptanceCriteria: List<String>
)

@Serializable
data class PlanListInfo(val plans: List<PlanInfo>)

@Serializable
data class CheckInfo(val check: String, val status: String, val message: String?)

@Serializable
data class ImplementationInfo(
    val id: String,
    val plan: String,
    val state: String,
    val branch: String,
    val worktree: String,
    val baseCommit: String,
    val headCommit: String?,
    val producers: List<String>,
    val checks: List<CheckInfo>,
    val suggestions: List<String>,
    val summary: String?,
    val deviations: List<String>,
    val assumptionsChanged: List<String>,
    val hard: List<String>,
    val warnings: List<String>
)

@Serializable
data class DraftInfo(val kind: String, val ideaId: String, val type: String, val label: String, val statement: String, val rationale: String)

@Serializable
data class FeedbackInfo(
    /** True when the proposals were filed; false when this is only the preview. */
    val filed: Boolean,
    val message: String,
    val drafts: List<DraftInfo>,
    val proposalIds: List<String>
)

@Serializable
data class ReviewInfo(val plan: String, val branch: String, val baseCommit: String, val tip: String, val merged: Boolean, val commits: List<String>, val changedFiles: List<String>)

@Serializable
data class MarkImplementedInfo(val plan: String, val status: String, val merged: Boolean)

/** Plans and implementations for agents: the same steps a person takes in the IDE. */
internal class ImplementationOps(private val project: Project) {

    private val plans get() = PlanService.getInstance(project)
    private val impl get() = ImplementationService.getInstance(project)

    private fun <T> guarded(block: () -> T): T = try {
        block()
    } catch (e: ImplementationException) {
        toolError(e.message ?: "The operation failed.")
    } catch (e: KnowledgeBaseException) {
        toolError(e.message ?: "The knowledge base could not be used.")
    }

    fun planInfo(p: Plan) = PlanInfo(
        p.id, ".acadus/plans/${p.id}.md", p.idea.idea, p.idea.version, p.status.wire, p.title, p.approvedBy,
        SmokeInfo(p.smoke.producer, p.smoke.target, p.smoke.params), p.acceptanceCriteria
    )

    fun planIdea(ideaId: String, indicator: ProgressIndicator?): PlanInfo {
        project.requireAcadusProject()
        return guarded { planInfo(plans.planFromIdea(ideaId, indicator)) }
    }

    fun listPlans(status: String): PlanListInfo {
        project.requireAcadusProject()
        val wanted = status.trim().ifEmpty { null }?.let { PlanStatus.of(it) ?: toolError("Unknown status '$status'. Use draft, approved, implemented, or abandoned.") }
        return PlanListInfo(guarded { plans.list() }.filter { wanted == null || it.status == wanted }.map { planInfo(it) })
    }

    fun approveDetails(planId: String): String {
        project.requireAcadusProject()
        val p = guarded { plans.load(planId) }
        return "An AI agent wants to approve plan ${p.id} (${p.title}) for ${p.idea.short}. Approving lets an agent build exactly what the plan says on its own branch. " +
            "Smoke run: ${p.smoke.producer}."
    }

    fun approve(planId: String): PlanInfo {
        project.requireAcadusProject()
        return guarded { planInfo(plans.approve(planId, System.getProperty("user.name") ?: "unknown")) }
    }

    fun implementDetails(planId: String): String {
        project.requireAcadusProject()
        val p = guarded { plans.load(planId) }
        return "An AI agent wants to start an implementation agent on plan ${p.id} (${p.title}). It will create the branch ${impl.branchName(p.id)} " +
            "in a worktree at ${impl.worktreePath(p.id).path}, run commands there, and use the model's time and cost. Nothing is pushed or merged."
    }

    fun implement(planId: String, commitPlan: Boolean, indicator: ProgressIndicator?): ImplementationInfo {
        project.requireAcadusProject()
        val outcome = guarded { impl.implement(planId, commitPlan, indicator) }
        val r = outcome.record
        val s = outcome.summary
        return info(r, outcome.worktree, s, outcome.warnings)
    }

    private fun info(r: ImplementationRecord, worktree: File, s: com.jetbrains.acadus.implementation.ImplementationSummary?, warnings: List<String> = emptyList()) =
        ImplementationInfo(
            r.id, r.plan, r.state, r.branch, worktree.path, r.baseCommit, r.headCommit, r.producers,
            r.checks.map { CheckInfo(it.check, it.status, it.message) }, r.suggestions,
            s?.summary, s?.deviations.orEmpty(), s?.assumptionsChanged.orEmpty(), s?.hard.orEmpty(), warnings
        )

    /** The drafts; with [confirm] they are also filed, after the caller has asked the person. */
    fun feedbackPreview(planId: String): List<com.jetbrains.acadus.implementation.ProposalDraft> {
        project.requireAcadusProject()
        val plan = guarded { plans.load(planId) }
        val summary = impl.loadSummary(planId) ?: toolError("Plan $planId has no implementation summary to draft proposals from.")
        return FeedbackService.getInstance(project).draft(plan, summary)
    }

    fun feedbackFile(planId: String, drafts: List<com.jetbrains.acadus.implementation.ProposalDraft>): List<String> {
        val ids = guarded { FeedbackService.getInstance(project).file(drafts).map { it.id } }
        if (ids.isNotEmpty()) guarded { impl.recordSuggestions(planId, ids) }
        return ids
    }

    fun draftInfo(d: com.jetbrains.acadus.implementation.ProposalDraft) = DraftInfo(d.kind.wire, d.ideaId, d.type, d.label, d.statement, d.rationale)

    fun review(planId: String): ReviewInfo {
        project.requireAcadusProject()
        val (record, dir) = impl.findRecord(planId) ?: toolError("There is no implementation record for plan $planId.")
        val git = GitWork(project.baseDirFile())
        val tip = git.resolve(record.branch) ?: record.headCommit ?: toolError("The branch ${record.branch} is gone and the record has no head commit.")
        val commits = runCatching { GitWork(dir).log(record.baseCommit, tip) }.getOrDefault(emptyList())
        val files = runCatching { git.changedFiles(record.baseCommit, tip) }.getOrDefault(emptyList())
        return ReviewInfo(planId, record.branch, record.baseCommit, tip, impl.isMerged(planId), commits, files)
    }

    fun markImplemented(planId: String, force: Boolean): MarkImplementedInfo {
        project.requireAcadusProject()
        val merged = impl.isMerged(planId)
        if (!merged && !force) toolError("The branch of plan $planId is not merged into the current branch. Merge it first, or pass force to mark the plan implemented anyway.")
        val p = guarded { plans.setStatus(planId, PlanStatus.IMPLEMENTED) }
        return MarkImplementedInfo(p.id, p.status.wire, merged)
    }
}

class AcadusImplementationToolset : McpToolset {

    @McpTool(name = "acadus_plan_idea")
    @McpDescription(
        "Drafts an implementation plan for an idea in the project's acadus-kb knowledge base and writes it to " +
        ".acadus/plans/<plan id>.md with status draft. A plan job reads the idea (statement, type, version, grounding, trajectory), the manifest " +
        "and the project's languages, and writes a brief, an approach, acceptance criteria (including the producer to add or " +
        "change with tests: idea@version and a smoke configuration), and what is out of scope. A person edits and approves " +
        "the plan; nothing is built. Uses the model of the plan role, so it costs money. Returns the plan."
    )
    suspend fun planIdea(
        @McpDescription("The idea id, like idea-trust-calibration-probe-k3x9q2.") ideaId: String
    ): PlanInfo = acadusTask("Acadus: planning an idea") { project, indicator -> ImplementationOps(project).planIdea(ideaId, indicator) }

    @McpTool(name = "acadus_plans")
    @McpDescription(
        "Lists the plans in .acadus/plans/, newest first, each with its idea version, status (draft, approved, implemented, abandoned), " +
        "smoke configuration, and acceptance criteria. Read-only."
    )
    suspend fun plans(
        @McpDescription("Only plans with this status. Empty lists all.") status: String = ""
    ): PlanListInfo = acadusCall { ImplementationOps(it).listPlans(status) }

    @McpTool(name = "acadus_approve_plan")
    @McpDescription(
        "Approves a draft plan: sets its status to approved and records who approved it and when. Approval is a person's decision, so the IDE asks " +
        "the user first unless MCP brave mode is on. Only an approved plan can be implemented."
    )
    suspend fun approvePlan(
        @McpDescription("The plan id, like plan-trust-probe-m4n8r1.") planId: String
    ): PlanInfo {
        val details = acadusCall { ImplementationOps(it).approveDetails(planId) }
        confirmWithUser("Acadus: approve a plan", details)
        return acadusCall { ImplementationOps(it).approve(planId) }
    }

    @McpTool(name = "acadus_implement_plan")
    @McpDescription(
        "Implements an approved plan: creates the branch acadus/<plan id> in a new git worktree outside the project, writes the implementation record " +
        "(.acadus/implementations/<id>.json, state running) on the branch, runs an implement agent there under the implement/v1 system prompt (edit and run, " +
        "time and cost limits from settings), then checks the definition of done in the worktree (manifest-valid, producer-declares-tests, smoke-run) and " +
        "finalizes the record as done or failed. A cancelled job is recorded as abandoned. Nothing is pushed or merged. Returns the record's state and " +
        "checks, with the agent's summary. The IDE asks the user first unless MCP brave mode is on."
    )
    suspend fun implementPlan(
        @McpDescription("The approved plan's id.") planId: String,
        @McpDescription("Commit the plan file first when it is not committed as it is on disk. Without it, an uncommitted plan is refused.") commitPlan: Boolean = false
    ): ImplementationInfo {
        val details = acadusCall { ImplementationOps(it).implementDetails(planId) }
        confirmWithUser("Acadus: implement a plan", details)
        return acadusTask("Acadus: implementing a plan") { project, indicator -> ImplementationOps(project).implement(planId, commitPlan, indicator) }
    }

    @McpTool(name = "acadus_implementation_feedback")
    @McpDescription(
        "Drafts proposals for the knowledge base from an implementation's summary (an ideation-edit when the work shows the idea's statement should change, " +
        "ideation-suggest items for changed assumptions and for what was hard). Without confirm, it only returns the drafts and files nothing. " +
        "With confirm true, it files them as proposals in acadus-kb (with acadus-kb ideation suggest and propose-edit) and stores the proposal ids in the implementation record; " +
        "a person still accepts or drops each proposal there. Filing is the user's decision: the IDE asks first unless MCP brave mode is on, so show the " +
        "drafts to the user before calling with confirm."
    )
    suspend fun implementationFeedback(
        @McpDescription("The plan id whose implementation to report on.") planId: String,
        @McpDescription("True to file the drafts. False (the default) returns them without filing.") confirm: Boolean = false
    ): FeedbackInfo {
        val drafts = acadusCall { ImplementationOps(it).feedbackPreview(planId) }
        val ops = { p: Project -> ImplementationOps(p) }
        val infos = acadusCall { p -> drafts.map { ops(p).draftInfo(it) } }
        if (!confirm || drafts.isEmpty()) {
            return FeedbackInfo(false, if (drafts.isEmpty()) "There is nothing to file." else "Preview only. Call again with confirm true to file ${drafts.size} proposal(s).", infos, emptyList())
        }
        confirmWithUser(
            "Acadus: file proposals in the knowledge base",
            "An AI agent wants to file ${drafts.size} proposal(s) for plan $planId in the knowledge base:\n" +
                drafts.joinToString("\n") { "- ${it.kind.wire}: ${it.label.ifBlank { it.statement.take(80) }}" } +
                "\nA person accepts or drops each one there; the idea is not changed."
        )
        val ids = acadusTask("Acadus: filing proposals") { p, _ -> ImplementationOps(p).feedbackFile(planId, drafts) }
        return FeedbackInfo(true, "Filed ${ids.size} proposal(s).", infos, ids)
    }

    @McpTool(name = "acadus_review_implementation")
    @McpDescription(
        "Summarizes an implementation for review: the branch, its base commit and tip, whether the branch is merged into the current branch, the commits, " +
        "and the files changed against the base commit. Read-only; merging is the person's job."
    )
    suspend fun reviewImplementation(
        @McpDescription("The plan id.") planId: String
    ): ReviewInfo = acadusCall { ImplementationOps(it).review(planId) }

    @McpTool(name = "acadus_mark_plan_implemented")
    @McpDescription(
        "Marks a plan implemented once its branch is merged into the project's current branch. Refused when the merge is not detected, unless force is true."
    )
    suspend fun markPlanImplemented(
        @McpDescription("The plan id.") planId: String,
        @McpDescription("Mark it even though no merge was detected.") force: Boolean = false
    ): MarkImplementedInfo = acadusCall { ImplementationOps(it).markImplemented(planId, force) }
}
