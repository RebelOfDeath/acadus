package com.jetbrains.acadus.mcp

import com.intellij.mcpserver.McpToolset
import com.intellij.mcpserver.annotations.McpDescription
import com.intellij.mcpserver.annotations.McpTool
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.adapters.exp.ConfigurationSummary
import com.jetbrains.acadus.adapters.exp.ExpAnswer
import com.jetbrains.acadus.adapters.exp.ExperimentComparison
import com.jetbrains.acadus.adapters.exp.ExperimentEntry
import com.jetbrains.acadus.adapters.exp.ExperimentFormat
import com.jetbrains.acadus.adapters.exp.ExperimentService
import com.jetbrains.acadus.adapters.exp.ExperimentStatus
import com.jetbrains.acadus.engine.ExperimentResultException
import com.jetbrains.acadus.engine.ExperimentResultRecorder
import com.jetbrains.acadus.engine.RecordExperimentResultInfo
import com.jetbrains.acadus.settings.RunnerKind
import kotlinx.serialization.Serializable

@Serializable
data class ExperimentInfo(
    val id: String,
    /** False when the experiment file has problems; they are in [problems] and the experiment cannot run. */
    val valid: Boolean,
    val problems: List<String>,
    val producer: String?,
    /** The idea versions the experiment tests, as `<idea id>@<version>`. */
    val tests: List<String>,
    /** `not-started`, `running`, `complete`, or `incomplete`; null for a file that could not be read. */
    val state: String?,
    val planned: Int?,
    val finished: Int,
    val running: Int,
    val pending: Int,
    val failed: Int,
    val cancelled: Int,
    val lost: Int
)

@Serializable
data class ExperimentListInfo(val experiments: List<ExperimentInfo>)

@Serializable
data class ExperimentRunInfo(
    val index: Int,
    val configuration: String,
    val seed: Long?,
    /** `pending`, `queued`, `running`, `finished`, `failed`, `cancelled`, or `lost`. */
    val state: String,
    val runId: String?,
    val reused: Boolean,
    val error: String?,
    val jobId: String?,
    val schedulerState: String?,
    val schedulerDetail: String?
)

@Serializable
data class ExperimentStatusInfo(
    val experimentId: String,
    val producer: String?,
    val state: String,
    val driverAlive: Boolean,
    /** Why the last invocation stopped: budget-runs, budget-hours, cancelled, interrupted, start-failures, driver-lost; null while it goes on or ended normally. */
    val stopped: String?,
    val target: String?,
    val commit: String?,
    val tests: List<String>,
    val startedAt: String?,
    val endedAt: String?,
    val planned: Int,
    val pending: Int,
    val queued: Int,
    val running: Int,
    val finished: Int,
    val failed: Int,
    val cancelled: Int,
    val lost: Int,
    val runs: List<ExperimentRunInfo>,
    val warnings: List<String>,
    /** What the call did, for a call that changes something (run, cancel). */
    val message: String? = null
)

@Serializable
data class ExperimentMetricInfo(val metric: String, val n: Int, val mean: Double?, val std: Double?, val min: Double?, val max: Double?)

@Serializable
data class ExperimentConfigurationInfo(
    val id: String,
    val key: String,
    val params: String,
    val finished: Int,
    val failed: Int,
    val cancelled: Int,
    val lost: Int,
    val pending: Int,
    val running: Int,
    val metrics: List<ExperimentMetricInfo>
)

@Serializable
data class ExperimentCompareInfo(
    val experimentId: String,
    val producer: String?,
    val commit: String?,
    val metrics: List<String>,
    val configurations: List<ExperimentConfigurationInfo>,
    /** False when no finished run produced a number: every metric then has n 0. */
    val hasValues: Boolean,
    val warnings: List<String>
)

/** The experiment tools over `acadus-exp experiment`; plain blocking code, so tests drive it without MCP. */
internal class ExperimentOps(private val project: Project) {

    private val service get() = project.service<ExperimentService>()

    fun requireAcadusExp() {
        project.requireAcadusProject()
        if (project.service<com.jetbrains.acadus.adapters.ExecutionService>().runnerKind() != RunnerKind.ACADUS_EXP) {
            toolError("Experiments need the acadus-exp runner, and this project uses the built-in runner (Settings > Tools > Acadus).")
        }
    }

    private fun <T> unwrap(answer: ExpAnswer<T>): T = answer.value ?: toolError(answer.error ?: "acadus-exp did not answer.")

    fun list(): ExperimentListInfo {
        requireAcadusExp()
        return ExperimentListInfo(unwrap(service.list()).map { info(it) })
    }

    fun status(id: String): ExperimentStatusInfo {
        requireAcadusExp()
        return statusInfo(unwrap(service.status(clean(id))))
    }

    fun compare(id: String): ExperimentCompareInfo {
        requireAcadusExp()
        return compareInfo(unwrap(service.compare(clean(id))))
    }

    /** The plan of a start, for the confirmation: refuses an unknown or invalid experiment first. */
    fun runConfirmation(id: String, target: String?, rerun: Boolean): String {
        requireAcadusExp()
        val plan = unwrap(service.dryRun(clean(id), target?.takeIf { it.isNotBlank() }, rerun))
        return "An AI agent wants to start experiment '${clean(id)}'${target?.takeIf { it.isNotBlank() }?.let { " on target '$it'" }.orEmpty()}" +
            "${if (rerun) " (every run again)" else ""}, which runs project code: ${plan.summary()}"
    }

    fun run(id: String, target: String?, rerun: Boolean): ExperimentStatusInfo {
        requireAcadusExp()
        val status = unwrap(service.start(clean(id), target?.takeIf { it.isNotBlank() }, rerun))
        return statusInfo(status, "Started the driver in the background (pid ${status.driverPid ?: "unknown"}). acadus_experiment_status shows how it goes.")
    }

    fun cancel(id: String): ExperimentStatusInfo {
        requireAcadusExp()
        return statusInfo(unwrap(service.cancel(clean(id))), "Cancelled.")
    }

    fun recordConfirmation(id: String, outcome: String, statement: String, tests: String): String {
        requireAcadusExp()
        project.requireAcadusProject()
        return guarded { ExperimentResultRecorder(project).confirmationDetails(clean(id), outcome, statement, tests) }
    }

    fun record(id: String, outcome: String, statement: String, tests: String, indicator: ProgressIndicator?): RecordExperimentResultInfo {
        requireAcadusExp()
        return guarded { ExperimentResultRecorder(project).record(clean(id), outcome, statement, tests, indicator) }
    }

    private fun <T> guarded(block: () -> T): T = try { block() } catch (e: ExperimentResultException) { toolError(e.message ?: "The experiment result could not be recorded.") }

    private fun clean(id: String): String = id.trim().ifEmpty { toolError("Pass the experiment id: acadus_experiments lists them.") }

    companion object {
        fun info(e: ExperimentEntry) = ExperimentInfo(
            e.id, e.valid, e.problems, e.producer, e.tests.map { it.toString() }, e.state, e.planned,
            e.counts?.finished ?: 0, e.counts?.running ?: 0, e.counts?.pending ?: 0, e.counts?.failed ?: 0, e.counts?.cancelled ?: 0, e.counts?.lost ?: 0
        )

        fun statusInfo(s: ExperimentStatus, message: String? = null) = ExperimentStatusInfo(
            s.experimentId, s.producer, s.state, s.driverAlive, s.stopped, s.target, s.commit, s.tests.map { it.toString() }, s.startedAt, s.endedAt,
            s.counts.planned, s.counts.pending, s.counts.queued, s.counts.running, s.counts.finished, s.counts.failed, s.counts.cancelled, s.counts.lost,
            s.runs.map { ExperimentRunInfo(it.index, it.configuration, it.seed, it.state, it.runId, it.reused, it.error, it.jobId, it.schedulerState, it.schedulerDetail) },
            s.warnings, message
        )

        fun compareInfo(c: ExperimentComparison) = ExperimentCompareInfo(
            c.experimentId, c.producer, c.commit, c.metrics, c.configurations.map { configuration(it) }, !c.hasNoValues, c.warnings
        )

        private fun configuration(c: ConfigurationSummary) = ExperimentConfigurationInfo(
            c.id, c.key, ExperimentFormat.params(c.params), c.runs.finished, c.runs.failed, c.runs.cancelled, c.runs.lost, c.runs.pending, c.runs.running,
            c.metrics.map { (name, m) -> ExperimentMetricInfo(name, m.n, m.mean, m.std, m.min, m.max) }
        )
    }
}

class AcadusExperimentsToolset : McpToolset {

    @McpTool(name = "acadus_experiments")
    @McpDescription(
        "Lists the experiments of the project (.acadus/experiments/<id>.yaml, sweeps of one producer over parameters " +
        "and seeds) from acadus-exp: id, producer, the idea versions tested, state (not-started, running, complete, " +
        "incomplete), and the counts of planned, finished, running, pending, failed, cancelled, and lost runs. An " +
        "invalid file is listed with valid false and its problems. Needs the acadus-exp runner."
    )
    suspend fun experiments(): ExperimentListInfo = acadusCall { ExperimentOps(it).list() }

    @McpTool(name = "acadus_experiment_status")
    @McpDescription(
        "The state of one experiment and of each planned run: configuration, seed, run id, state, whether an earlier " +
        "run was reused, and on a Slurm target the job id and the scheduler state and detail. Also whether the driver " +
        "is alive and why the last invocation stopped (stopped: driver-lost means the driver died and its runs may go on)."
    )
    suspend fun experimentStatus(
        @McpDescription("The experiment id: the id acadus_experiments returns.") experimentId: String
    ): ExperimentStatusInfo = acadusCall { ExperimentOps(it).status(experimentId) }

    @McpTool(name = "acadus_experiment_compare")
    @McpDescription(
        "Compares the configurations of an experiment: for each configuration and each value artifact of the " +
        "producer, the mean, the sample standard deviation (null for one run), min, max, and the number of finished " +
        "runs n, plus the counts of finished, failed, cancelled, lost, running, and pending runs. hasValues is false " +
        "when no finished run produced a number."
    )
    suspend fun experimentCompare(
        @McpDescription("The experiment id: the id acadus_experiments returns.") experimentId: String
    ): ExperimentCompareInfo = acadusCall { ExperimentOps(it).compare(experimentId) }

    @McpTool(name = "acadus_run_experiment")
    @McpDescription(
        "Starts an experiment: acadus-exp expands the file into runs and starts them within its concurrency and " +
        "budget, in a background driver that outlives this call and the IDE. Returns the first state; poll " +
        "acadus_experiment_status. Runs already finished at the current commit are reused unless rerun is true. " +
        "target names a target from acadus_targets (default: the experiment's, the producer's, or the configured " +
        "default). Runs project code, so the IDE asks the user first, showing how many runs will start, unless MCP " +
        "brave mode is on."
    )
    suspend fun runExperiment(
        @McpDescription("The experiment id: the id acadus_experiments returns.") experimentId: String,
        @McpDescription("acadus-exp target to run on; see acadus_targets. Leave empty for the experiment's own.") target: String = "",
        @McpDescription("Plan every run again, also those that finished at this commit.") rerun: Boolean = false
    ): ExperimentStatusInfo {
        val details = acadusCall { ExperimentOps(it).runConfirmation(experimentId, target, rerun) }
        confirmWithUser("Acadus: run experiment '${experimentId.trim()}'", details)
        return acadusTask("Acadus: starting experiment ${experimentId.trim()}") { project, _ -> ExperimentOps(project).run(experimentId, target, rerun) }
    }

    @McpTool(name = "acadus_cancel_experiment")
    @McpDescription(
        "Cancels an experiment: its driver stops starting runs and the runs in progress are cancelled. Finished runs " +
        "are kept. Nothing in progress or pending is a no-op, reported as the unchanged state."
    )
    suspend fun cancelExperiment(
        @McpDescription("The experiment id: the id acadus_experiments returns.") experimentId: String
    ): ExperimentStatusInfo = acadusCall { ExperimentOps(it).cancel(experimentId) }

    @McpTool(name = "acadus_record_experiment_result")
    @McpDescription(
        "Records what an experiment showed about a version of an idea in the project's acadus-kb knowledge base as " +
        "one result citing every finished run: acadus-exp experiment export writes the run exports and a bundle " +
        "(it aggregates first), then acadus-kb ideation result add records them. acadus-kb files a status proposal " +
        "for a person to approve and never changes an idea's status. The outcome and the statement are the user's " +
        "findings, so ask the user before choosing them. An experiment with unfinished runs is refused by acadus-exp. " +
        "Needs a knowledge base in a local folder with the ideation extension enabled; for another connection " +
        "supported is false and the message says why. An acadus-kb that does not read the experiment bundle or " +
        "acadus-run/2 gets the older forms (experimentIncluded false says the result has no experiment block; " +
        "attempts lists what was tried). The IDE asks the user first unless MCP brave mode is on."
    )
    suspend fun recordExperimentResult(
        @McpDescription("The experiment id: the id acadus_experiments returns.") experimentId: String,
        @McpDescription("supports, contradicts, mixed, or inconclusive.") outcome: String,
        @McpDescription("What the experiment showed, in a person's words. A line cannot start with '## '.") statement: String,
        @McpDescription("The idea version tested, as <idea id>@<version> or acadus-kb:<kb id>/<idea id>@<version>. Leave empty to use the one the experiment file names.") tests: String = ""
    ): RecordExperimentResultInfo {
        val details = acadusCall { ExperimentOps(it).recordConfirmation(experimentId, outcome, statement, tests) }
        confirmWithUser("Acadus: record an experiment result in the knowledge base", details)
        return acadusTask("Acadus: recording an experiment result") { project, indicator ->
            ExperimentOps(project).record(experimentId, outcome, statement, tests, indicator).also { info ->
                info.resultId?.let {
                    com.jetbrains.acadus.ui.DiscussResultFlow.offer(
                        project, info.message, com.jetbrains.acadus.trajectory.ResultFacts(it, outcome.trim().lowercase(), statement.trim(), tests.trim())
                    )
                }
            }
        }
    }
}
