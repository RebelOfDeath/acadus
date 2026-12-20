package com.jetbrains.acadus.mcp

import com.intellij.mcpserver.McpToolset
import com.intellij.mcpserver.annotations.McpDescription
import com.intellij.mcpserver.annotations.McpTool
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.trajectory.DiscussResultException
import com.jetbrains.acadus.trajectory.DiscussResultInfo
import com.jetbrains.acadus.trajectory.DiscussResultService
import com.jetbrains.acadus.trajectory.EventKind
import com.jetbrains.acadus.trajectory.NavTarget
import com.jetbrains.acadus.trajectory.ResultFacts
import com.jetbrains.acadus.trajectory.TrajectoryException
import com.jetbrains.acadus.trajectory.TrajectoryService
import com.jetbrains.acadus.ui.TrajectoryTab
import com.jetbrains.acadus.ui.kb.KnowledgeBaseTab
import kotlinx.serialization.Serializable

@Serializable
data class TrajectoryEventInfo(
    /** The instant as the source wrote it. */
    val at: String,
    val kind: String,
    val version: Int? = null,
    /** `knowledge-base`, `project`, or both for an event seen on both sides. */
    val seenIn: List<String>,
    val id: String? = null,
    val title: String,
    val detail: String,
    /** Where the event can be opened: `kb:<route>`, `file:<path>`, `experiment:<id>`, `logs:<run id>`, `diff:<base>..<head>`. */
    val targets: List<String>
)

@Serializable
data class TrajectoryInfo(
    val ideaId: String,
    val title: String? = null,
    val status: String? = null,
    val currentVersion: Int? = null,
    /** What is missing and why: no knowledge base, an idea the project has never seen, no grounding yet. */
    val notes: List<String>,
    /** How many events the idea has before the filters. */
    val total: Int,
    val events: List<TrajectoryEventInfo>,
    /** True when [events] stops at the limit. */
    val truncated: Boolean = false
)

internal class TrajectoryOps(private val project: Project) {

    fun trajectory(ideaId: String, kinds: String, version: Int, limit: Int, indicator: ProgressIndicator? = null): TrajectoryInfo {
        project.requireAcadusProject()
        val wanted = kinds.split(',').map { it.trim() }.filter { it.isNotEmpty() }.map {
            EventKind.ofWire(it) ?: toolError("Unknown event kind '$it'. Use any of: ${EventKind.entries.joinToString(", ") { k -> k.wire }}.")
        }.toSet().takeIf { it.isNotEmpty() }
        val t = try {
            TrajectoryService.getInstance(project).load(ideaId, indicator)
        } catch (e: TrajectoryException) {
            toolError(e.message ?: "The trajectory could not be read.")
        }
        val shown = t.filtered(wanted, version.takeIf { it > 0 })
        val cap = limit.coerceIn(1, 500)
        return TrajectoryInfo(
            ideaId = t.ideaId, title = t.title, status = t.status, currentVersion = t.currentVersion, notes = t.notes, total = t.events.size,
            events = shown.take(cap).map { e ->
                TrajectoryEventInfo(e.atText, e.kind.wire, e.version, e.sides.sortedBy { it.ordinal }.map { if (it.name == "KB") "knowledge-base" else "project" }, e.id, e.title, e.detail, e.targets.map(::targetText))
            },
            truncated = shown.size > cap
        )
    }

    fun start(resultId: String, indicator: ProgressIndicator?): DiscussResultInfo {
        project.requireAcadusProject()
        return guarded { DiscussResultService.getInstance(project).start(ResultFacts(cleanResult(resultId)), indicator) }
    }

    fun seedText(resultId: String): String {
        project.requireAcadusProject()
        return guarded { DiscussResultService.getInstance(project).seedText(ResultFacts(cleanResult(resultId))) }
    }

    fun estimate(session: String, seed: String, indicator: ProgressIndicator?): Double? = DiscussResultService.getInstance(project).estimate(session, seed, indicator)

    fun send(session: String, seed: String, indicator: ProgressIndicator?): String? {
        val res = guarded { DiscussResultService.getInstance(project).sendSeed(session, seed, indicator) }
        return if (res.ok) null else res.failureMessage()
    }

    fun problem(): String? = DiscussResultService.getInstance(project).problem()

    private fun cleanResult(id: String): String {
        val clean = id.trim()
        if (!RESULT_ID.matches(clean)) toolError("'resultId' is the id of a result in the knowledge base, like result-triage-cut-latency-q7m2xa.")
        return clean
    }

    private fun <T> guarded(block: () -> T): T = try { block() } catch (e: DiscussResultException) { toolError(e.message ?: "The session could not be started.") }

    companion object {
        private val RESULT_ID = Regex("^result-[a-z0-9-]+$")

        fun targetText(t: NavTarget): String = when (t) {
            is NavTarget.KbRoute -> "kb:${t.route}"
            is NavTarget.ProjectFile -> "file:${t.path}"
            is NavTarget.Experiment -> "experiment:${t.id}"
            is NavTarget.RunLogs -> "logs:${t.runId}"
            is NavTarget.CommitDiff -> "diff:${t.base}..${t.head}"
        }
    }
}

/** One trajectory for an idea across the knowledge base and the project, and the "new questions" edge of the loop. */
class AcadusTrajectoryToolset : McpToolset {

    @McpTool(name = "acadus_idea_trajectory")
    @McpDescription(
        "Returns one time-ordered trajectory of an idea, joining acadus-kb (versions, accepted literature grounding, " +
        "sessions, related ideas, code behind its runs, results with their experiment and runs, status proposals) with " +
        "the project (plans in .acadus/plans, implementation records in .acadus/implementations, experiments whose tests " +
        "name the idea, and run records whose tests name it). An implementation, an experiment, or a run seen on both " +
        "sides is one event with seenIn naming both. Events with the same instant are ordered by kind: version, grounding, " +
        "session, related-idea, plan, code, experiment, run, result, status. Without a usable knowledge base only the " +
        "project's side is returned, and for an idea the project has never seen only the knowledge base's; notes says which. " +
        "Read-only. Each event has targets that name where to open it. With open true the trajectory also opens in the IDE."
    )
    suspend fun ideaTrajectory(
        @McpDescription("The idea id, like idea-trust-calibration-probe-k3x9q2.") ideaId: String,
        @McpDescription("Comma-separated kinds to keep: version, grounding, session, related-idea, plan, code, experiment, run, result, status. Empty keeps all.") kinds: String = "",
        @McpDescription("Keep only events about this idea version, plus events that name no version. 0 keeps all versions.") version: Int = 0,
        @McpDescription("The most events to return, at most 500.") limit: Int = 200,
        @McpDescription("True to also open the trajectory tab in the IDE for the user.") open: Boolean = false
    ): TrajectoryInfo {
        val info = acadusTask("Acadus: reading the trajectory of an idea") { project, indicator ->
            TrajectoryOps(project).trajectory(ideaId, kinds, version, limit, indicator)
        }
        if (open) acadusCall { project -> onEdt { TrajectoryTab.open(project, ideaId.trim()) } }
        return info
    }

    @McpTool(name = "acadus_discuss_result")
    @McpDescription(
        "Starts an ideation session in the project's acadus-kb about a result that was recorded (the resultId from " +
        "acadus_record_result, acadus_record_experiment_result, or the trajectory) and opens it in the IDE's knowledge base tab. " +
        "Starting a session costs nothing, and every reader of the knowledge base can see it. acadus-kb cannot yet store an " +
        "opening context with a session, so the result is not in the session until it is sent as the first turn, which calls a " +
        "model and files suggestions (it costs money; the IDE shows acadus-kb's estimate and asks again). With send false the " +
        "tool only starts the session and returns the seed text, so the user can send it. With send true the tool also sends " +
        "the seed after the user confirms; pass the session id from an earlier call to send into that session instead of " +
        "starting a second one. Needs a knowledge base reached by a local folder or a command, with the ideation extension. " +
        "The IDE asks the user first unless MCP brave mode is on."
    )
    suspend fun discussResult(
        @McpDescription("The result id in the knowledge base, like result-triage-cut-latency-q7m2xa.") resultId: String,
        @McpDescription("True to send the seed as the first turn after a second confirmation that names the cost.") send: Boolean = false,
        @McpDescription("An existing session id to send the seed into. Leave empty to start a new session.") session: String = ""
    ): DiscussResultInfo {
        acadusCall { project -> TrajectoryOps(project).problem()?.let { toolError(it) } }
        var info: DiscussResultInfo
        if (session.isBlank()) {
            confirmWithUser(
                "Acadus: start an ideation session about a result",
                "An AI agent wants to start a session in the knowledge base about result '${resultId.trim()}'. Starting a session calls no model and costs nothing; " +
                    "every reader of the knowledge base can see it." + if (send) " It also asks to send the result as the first turn, which you will be asked about separately." else ""
            )
            info = acadusTask("Acadus: starting a session") { project, indicator -> TrajectoryOps(project).start(resultId, indicator) }
            info.route?.let { route -> acadusCall { project -> onEdt { KnowledgeBaseTab.open(project, route) } } }
            if (info.seeded || !send) return info
        } else {
            val seed = acadusCall { project -> TrajectoryOps(project).seedText(resultId) }
            info = DiscussResultInfo(true, "Using session ${session.trim()}.", resultId.trim(), session.trim(), DiscussResultService.routeOf(session.trim()), seedText = seed)
            if (!send) return info
        }
        val sessionId = info.sessionId ?: return info
        val estimate = acadusTask("Acadus: estimating the cost of a turn") { project, indicator -> TrajectoryOps(project).estimate(sessionId, info.seedText, indicator) }
        confirmWithUser(
            "Acadus: send a result to the assistant (calls a model)",
            DiscussResultService.confirmationText(info.resultId, estimate)
        )
        val failure = acadusTask("Acadus: sending the result as a turn") { project, indicator -> TrajectoryOps(project).send(sessionId, info.seedText, indicator) }
        if (failure != null) return info.copy(success = false, message = "The turn was not sent: $failure", estimatedCostUsd = estimate)
        info.route?.let { route -> acadusCall { project -> onEdt { KnowledgeBaseTab.open(project, route) } } }
        return info.copy(seedSent = true, estimatedCostUsd = estimate, message = "Sent the result as the first turn of $sessionId.")
    }
}
