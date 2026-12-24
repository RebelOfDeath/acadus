package io.acadus.mcp

import com.intellij.mcpserver.McpToolset
import com.intellij.mcpserver.annotations.McpDescription
import com.intellij.mcpserver.annotations.McpTool
import com.intellij.openapi.components.service
import com.intellij.openapi.diagnostic.thisLogger
import com.intellij.openapi.progress.ProcessCanceledException
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import io.acadus.engine.PropagationService
import io.acadus.engine.ProvenanceGraphService
import io.acadus.model.PropagationResult
import io.acadus.model.ProposedRewrite
import io.acadus.engine.rules.ModelCall
import io.acadus.engine.rules.RuleState
import io.acadus.engine.rules.RulesException
import io.acadus.engine.rules.TextRuleService
import io.acadus.engine.rules.WordingService
import io.acadus.settings.AcadusSettings
import io.acadus.settings.RulesOnBroken
import io.acadus.settings.AcadusProjectSettings
import io.acadus.ui.RewriteApprovalFlow
import kotlinx.serialization.Serializable

@Serializable
data class ProducerRunReport(
    val producerId: String,
    val succeeded: Boolean,
    val exitCode: Int,
    val timedOut: Boolean,
    val cancelled: Boolean,
    val durationMs: Long,
    val notRunReason: String?,
    val changedArtifacts: List<String>,
    val unchangedArtifacts: List<String>,
    val stderrTail: String,
    val stderrFile: String?,
    /** `acadus-exp` or `built-in`: the runner that ran the producer, when it ran. */
    val runner: String? = null,
    /** The run record's id (`.acadus/runs/<id>.json`), when a run was created. */
    val runId: String? = null,
    /** The run's lifecycle state (`finished`, `failed`, `cancelled`, `lost`), when known. */
    val state: String? = null,
    /** Why nothing ran or the run could not be followed, such as `acadus-exp-missing` or `unknown-target`. */
    val failureCode: String? = null
)

@Serializable
data class RewriteInfo(
    val rewriteId: String,
    val artifactId: String,
    val file: String,
    val line: Int?,
    val original: String,
    val proposed: String
)

@Serializable
data class RegenerationReport(
    val runs: List<ProducerRunReport>,
    val proposedRewrites: List<RewriteInfo>,
    val remainingStale: List<StaleArtifactInfo>,
    /** After the runs, the text rules that are broken, cannot be tested, or cannot be read. */
    val ruleProblems: List<RuleInfo> = emptyList()
)

@Serializable
data class PendingRewrites(val rewrites: List<RewriteInfo>)

/** Proposals of acadus_suggest_wording. [failures] are sentences without one, as `file:line: why`. */
@Serializable
data class SuggestedWordingInfo(val rewrites: List<RewriteInfo>, val failures: List<String>)

@Serializable
data class RewriteDecision(val rewriteId: String, val applied: Boolean, val reason: String?)

/**
 * Regenerate / propagate, minus the modal approval loop: proposed prose rewrites are parked in
 * [AcadusMcpSession] for the agent to apply or discard, which is what the dialog decides.
 */
internal class RegenerationOps(private val project: Project) {

    private val propagation get() = project.service<PropagationService>()
    private val session get() = AcadusMcpSession.getInstance(project)

    /** Resolves the producer to run from either id, as Regenerate Element does from the caret's artifact. */
    fun resolveProducer(producerId: String?, artifactId: String?): String {
        project.requireAcadusProject()
        val graph = project.service<ProvenanceGraphService>()
        return when {
            !producerId.isNullOrBlank() -> producerId.also {
                if (graph.graph().producers.none { p -> p.id == it }) toolError(unknownProducer(it))
            }
            !artifactId.isNullOrBlank() -> graph.producerForArtifact(artifactId)?.id
                ?: toolError("Unknown artifact '$artifactId'. acadus_list_artifacts lists the declared artifacts.")
            else -> toolError("Pass producerId or artifactId.")
        }
    }

    /**
     * Runs one producer through the runner the settings name. [target] and [params] go to
     * acadus-exp; the built-in runner has neither, so passing one with it is an error that
     * says so, and nothing runs.
     */
    fun regenerate(producerId: String, indicator: ProgressIndicator, target: String? = null, params: Map<String, String>? = null): RegenerationReport {
        requireRunnerFor(target, params)
        return report(listOf(propagation.regenerateProducer(producerId, indicator, target?.takeIf { it.isNotBlank() }, params.orEmpty())), indicator)
    }

    fun regenerateAllStale(indicator: ProgressIndicator, target: String? = null): RegenerationReport {
        project.requireAcadusProject()
        requireRunnerFor(target, null)
        return report(propagation.regenerateAllStale(indicator, target?.takeIf { it.isNotBlank() }), indicator)
    }

    fun checkRunnerFor(target: String?, params: Map<String, String>?) = requireRunnerFor(target, params)

    private fun requireRunnerFor(target: String?, params: Map<String, String>?) {
        if (target.isNullOrBlank() && params.isNullOrEmpty()) return
        if (project.service<io.acadus.adapters.ExecutionService>().runnerKind() != io.acadus.settings.RunnerKind.ACADUS_EXP) {
            toolError("A target or parameters need the acadus-exp runner, and this project uses the built-in runner (Settings > Tools > Acadus).")
        }
    }

    fun propagateFromOutputs(producerId: String, indicator: ProgressIndicator): RegenerationReport =
        report(listOf(propagation.propagateOnly(producerId, indicator)), indicator)

    /** Suggest wording for the broken rules [refs] name, or for all of them, and park the proposals for a decision. */
    fun suggestWording(refs: List<RuleRef>, indicator: ProgressIndicator?): SuggestedWordingInfo {
        project.requireAcadusProject()
        if (refs.isNotEmpty()) {
            val rules = project.service<TextRuleService>().check().rules
            for (ref in refs) {
                val rule = rules.firstOrNull { it.file == ref.file && it.line == ref.line }
                if (rule?.checked?.state != RuleState.BROKEN) {
                    toolError("No broken rule at ${ref.file}:${ref.line}. acadus_check_rules lists the rules.")
                }
            }
        }
        val outcome = try {
            project.service<WordingService>().suggest(indicator) { rule ->
                refs.isEmpty() || refs.any { it.file == rule.file && it.line == rule.line }
            }
        } catch (e: RulesException) {
            toolError(e.message.orEmpty())
        }
        return SuggestedWordingInfo(park(outcome.rewrites), outcome.failures)
    }

    /** Keep proposals for a decision. A new proposal for a sentence takes the place of the one that waits. */
    private fun park(rewrites: List<ProposedRewrite>): List<RewriteInfo> {
        for ((id, waiting) in session.pendingRewrites()) {
            val again = rewrites.any {
                it.manuscriptPath == waiting.manuscriptPath && it.originalSentence == waiting.originalSentence
            }
            if (again) session.removeRewrite(id)
        }
        return session.addRewrites(rewrites).map { (id, rewrite) -> rewriteInfo(id, rewrite) }
    }

    /** With the setting `SUGGEST`, wording for the claims that a run broke. A failed call leaves them in `ruleProblems`. */
    private fun wordingAfterRun(indicator: ProgressIndicator): List<RewriteInfo> {
        if (AcadusSettings.getInstance().state.rulesOnBroken != RulesOnBroken.SUGGEST || !ModelCall.allowed(project)) {
            return emptyList()
        }
        return try {
            park(project.service<WordingService>().suggest(indicator).rewrites)
        } catch (e: ProcessCanceledException) {
            throw e
        } catch (e: Exception) {
            thisLogger().warn("Suggesting wording failed: ${e.message}")
            emptyList()
        }
    }

    fun pendingRewrites(): PendingRewrites =
        PendingRewrites(session.pendingRewrites().map { (id, rewrite) -> rewriteInfo(id, rewrite) })

    fun applyRewrite(rewriteId: String, replacement: String?): RewriteDecision {
        val rewrite = session.rewrite(rewriteId) ?: toolError(unknownRewrite(rewriteId))
        val skipReason = onEdt {
            RewriteApprovalFlow.tryApplyRewrite(project, rewrite, replacement ?: rewrite.proposedSentence)
        }
        if (skipReason != null) {
            return RewriteDecision(rewriteId, applied = false, reason = "$skipReason; regenerate to get a fresh proposal")
        }
        session.removeRewrite(rewriteId)
        AcadusProjectSettings.getInstance(project).state.onboardingApproved = true
        return RewriteDecision(rewriteId, applied = true, reason = null)
    }

    fun discardRewrite(rewriteId: String): RewriteDecision {
        if (rewriteId == "all") {
            val count = session.clearRewrites()
            return RewriteDecision(rewriteId, applied = false, reason = "discarded $count rewrite(s)")
        }
        session.removeRewrite(rewriteId) ?: toolError(unknownRewrite(rewriteId))
        return RewriteDecision(rewriteId, applied = false, reason = "discarded")
    }

    private fun report(results: List<PropagationResult>, indicator: ProgressIndicator): RegenerationReport {
        val stored = results.filter { it.executed.succeeded }.flatMap { it.proposedRewrites }
            .let { session.addRewrites(it) }
        return RegenerationReport(
            runs = results.map { r ->
                ProducerRunReport(
                    producerId = r.producerId,
                    succeeded = r.executed.succeeded,
                    exitCode = r.executed.exitCode,
                    timedOut = r.executed.timedOut,
                    cancelled = r.executed.cancelled,
                    durationMs = r.executed.durationMs,
                    notRunReason = r.notRunReason,
                    changedArtifacts = r.updatedArtifacts.filter { it.changed }.map { it.artifactId },
                    unchangedArtifacts = r.updatedArtifacts.filter { !it.changed }.map { it.artifactId },
                    stderrTail = if (r.executed.succeeded) "" else r.executed.stderr.tail(4000),
                    stderrFile = r.stderrFilePath?.let { project.relativize(java.io.File(it)) },
                    runner = r.executed.runner,
                    runId = r.executed.runId,
                    state = r.executed.state,
                    failureCode = r.executed.failureCode
                )
            },
            proposedRewrites = stored.map { (id, rewrite) -> rewriteInfo(id, rewrite) } +
                if (results.any { it.executed.succeeded }) wordingAfterRun(indicator) else emptyList(),
            remainingStale = ProvenanceOps(project).staleArtifacts(),
            ruleProblems = TextRulesOps(project).problems()
        )
    }

    private fun rewriteInfo(id: String, rewrite: ProposedRewrite) = RewriteInfo(
        rewriteId = id,
        artifactId = rewrite.binding.artifactId,
        file = rewrite.manuscriptPath,
        line = if (rewrite.sentenceStartOffset >= 0) project.lineOf(rewrite.manuscriptPath, rewrite.sentenceStartOffset) else null,
        original = rewrite.originalSentence,
        proposed = rewrite.proposedSentence
    )

    private fun unknownRewrite(id: String) = "No pending rewrite '$id'. acadus_list_pending_rewrites lists them."
}

class AcadusRegenerationToolset : McpToolset {

    @McpTool(name = "acadus_regenerate")
    @McpDescription(
        "Reruns one producer's script, records the run, propagates its new values into the generated " +
        "values file, and refreshes staleness. ruleProblems lists the text rules that the new values " +
        "break, which are sentences that are false now (see acadus_suggest_wording). Rewrites, when a " +
        "setting asks for them, are returned with ids and never applied automatically (see " +
        "acadus_apply_rewrite). Pass producerId or artifactId. " +
        "The run goes through the runner the project's settings name (acadus-exp, or the built-in " +
        "local runner); each run report says which. With acadus-exp, target names a target from " +
        "acadus_targets and params overrides declared parameters (name to value); both are errors " +
        "with the built-in runner. A run on a remote target can take long and waits for it. " +
        "Runs project code, so the IDE asks the user first unless MCP brave mode is on."
    )
    suspend fun regenerate(
        @McpDescription("Producer to rerun.") producerId: String? = null,
        @McpDescription("Alternatively, an artifact whose producer should rerun.") artifactId: String? = null,
        @McpDescription("acadus-exp target to run on; see acadus_targets. Default: the producer's or the configured default target.") target: String? = null,
        @McpDescription("acadus-exp parameter overrides, parameter name to value, checked against the producer's declared params.") params: Map<String, String>? = null
    ): RegenerationReport {
        val id = acadusCall { RegenerationOps(it).resolveProducer(producerId, artifactId) }
        acadusCall { RegenerationOps(it).checkRunnerFor(target, params) }
        confirmWithUser("Acadus: regenerate '$id'", "An AI agent wants to rerun producer '$id'${target?.let { " on target '$it'" }.orEmpty()} and propagate its outputs.")
        return acadusTask("Acadus: regenerating $id") { project, indicator -> RegenerationOps(project).regenerate(id, indicator, target, params) }
    }

    @McpTool(name = "acadus_regenerate_all_stale")
    @McpDescription(
        "Reruns every producer with stale artifacts, plus affected downstream producers, in dependency " +
        "order; downstream producers of a failed one are skipped with a reason. Returns per-producer " +
        "results and proposed prose rewrites. Uses the project's runner (see acadus_regenerate); with " +
        "acadus-exp, target names the target for every producer. Runs project code, so the IDE asks " +
        "the user first unless MCP brave mode is on."
    )
    suspend fun regenerateAllStale(
        @McpDescription("acadus-exp target to run every producer on; see acadus_targets. Default: each producer's own.") target: String? = null
    ): RegenerationReport {
        acadusCall { RegenerationOps(it).checkRunnerFor(target, null) }
        confirmWithUser("Acadus: regenerate all stale artifacts", "An AI agent wants to rerun every producer with stale artifacts.")
        return acadusTask("Acadus: regenerating stale artifacts") { project, indicator -> RegenerationOps(project).regenerateAllStale(indicator, target) }
    }

    @McpTool(name = "acadus_propagate_from_outputs")
    @McpDescription(
        "Adopts a producer's outputs as they are on disk without rerunning its script (for results " +
        "produced elsewhere, such as a cluster or CI): rehashes them, writes the values file and " +
        "records a fresh fingerprint. Proposes no rewrites."
    )
    suspend fun propagateFromOutputs(
        @McpDescription("Producer whose current outputs to adopt.") producerId: String
    ): RegenerationReport {
        val id = acadusCall { RegenerationOps(it).resolveProducer(producerId, null) }
        return acadusTask("Acadus: propagating $id") { project, indicator -> RegenerationOps(project).propagateFromOutputs(id, indicator) }
    }

    @McpTool(name = "acadus_list_pending_rewrites")
    @McpDescription("Lists proposed prose rewrites from acadus_suggest_wording and earlier regenerations that are not yet applied or discarded.")
    suspend fun listPendingRewrites(): PendingRewrites = acadusCall { RegenerationOps(it).pendingRewrites() }

    @McpTool(name = "acadus_apply_rewrite")
    @McpDescription(
        "Applies a proposed prose rewrite to the manuscript, what approving it in the review dialog " +
        "does. A proposal from acadus_suggest_wording replaces the sentence together with the rules above " +
        "it, and those rules then wait for acadus_accept_rules. Pass replacementText to apply your own edited " +
        "version of the passage instead. Skipped, with the reason, if the passage changed since it was proposed."
    )
    suspend fun applyRewrite(
        @McpDescription("Rewrite id from acadus_suggest_wording, a regeneration result or acadus_list_pending_rewrites.") rewriteId: String,
        @McpDescription("Text to write over the original passage instead of the proposal.") replacementText: String? = null
    ): RewriteDecision = acadusCall { RegenerationOps(it).applyRewrite(rewriteId, replacementText) }

    @McpTool(name = "acadus_discard_rewrite")
    @McpDescription("Discards a proposed prose rewrite without touching the manuscript. Pass 'all' to discard every pending one.")
    suspend fun discardRewrite(
        @McpDescription("Rewrite id, or 'all'.") rewriteId: String
    ): RewriteDecision = acadusCall { RegenerationOps(it).discardRewrite(rewriteId) }
}
