package com.jetbrains.acadus.adapters.exp

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.Service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.engine.AcadusEvents
import com.jetbrains.acadus.settings.AcadusRunnerSettings
import com.jetbrains.acadus.settings.RunnerKind
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/** What a command gave: a [value], or a [error] message with acadus-exp's failure [code] when it had one. */
class ExpAnswer<out T>(val value: T?, val error: String? = null, val code: String? = null) {
    val ok: Boolean get() = value != null && error == null

    companion object {
        fun <T> failed(message: String, code: String? = null): ExpAnswer<T> = ExpAnswer(null, message, code)
    }
}

/** The `experiment export` answer: where the bundle is and the acadus-kb command it prints. */
data class ExperimentExport(
    val bundle: String?,
    val directory: String?,
    val runs: Int,
    val excluded: Int,
    val runFormat: String?,
    /** `argv` of the printed command, starting with `acadus-kb`. */
    val argv: List<String>,
    val warnings: List<String>
)

/** The `experiment aggregate` answer. */
data class ExperimentAggregateInfo(val path: String?, val runId: String?, val reused: Boolean, val runs: Int, val configurations: Int)

/**
 * Everything the plugin asks acadus-exp about experiments (`acadus-exp experiment ...`), and the
 * following of experiments that are running: a background task polls `experiment status` with the
 * back-off of [RunWatcher] and ends when the driver and every run are over. Experiments left in
 * flight when the IDE closed are found again on project open from their state files
 * (`.acadus/experiments/<id>.state.json`) and followed again.
 */
@Service(Service.Level.PROJECT)
class ExperimentService(private val project: Project) {

    private val followed = ConcurrentHashMap.newKeySet<String>()

    private fun root(): File? = project.basePath?.let { File(it) }

    fun isAcadusExpRunner(): Boolean = AcadusRunnerSettings.getInstance(project).runner() == RunnerKind.ACADUS_EXP

    fun isFollowed(id: String): Boolean = id in followed

    private fun <T> command(args: List<String>, timeoutMs: Int = 120_000, indicator: ProgressIndicator? = null, parse: (JsonObject) -> T): ExpAnswer<T> {
        val exe = AcadusExpCli.resolve(project) ?: return ExpAnswer.failed("acadus-exp is not installed. " + AcadusExpRunner.MISSING_MESSAGE, "acadus-exp-missing")
        val r = AcadusExpCli.run(exe.path, root(), args, timeoutMs, indicator)
        if (!r.ok) return ExpAnswer.failed(failureText(r), r.code ?: if (r.startError != null) "acadus-exp-missing" else null)
        return ExpAnswer(parse(r.json!!))
    }

    /** The reason, with the invalid-experiment problems appended when acadus-exp lists them. */
    private fun failureText(r: AcadusExpCli.Result): String {
        val problems = ExperimentEntry.problemTexts(r.json?.get("problems"))
        return r.failureMessage() + if (problems.isEmpty()) "" else ": " + problems.joinToString("; ")
    }

    fun list(): ExpAnswer<List<ExperimentEntry>> = command(listOf("experiment", "list")) { json ->
        (json["experiments"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonObject)?.let { o -> ExperimentEntry.of(o) } }
    }

    fun status(id: String): ExpAnswer<ExperimentStatus> = command(listOf("experiment", "status", id)) { ExperimentStatus.of(it) }

    fun compare(id: String): ExpAnswer<ExperimentComparison> = command(listOf("experiment", "compare", id)) { ExperimentComparison.of(it) }

    /** `experiment run ID --dry-run`, with the target when one is chosen. */
    fun dryRun(id: String, target: String?, rerun: Boolean = false): ExpAnswer<ExperimentPlan> =
        command(runArgs(id, target, rerun) + "--dry-run") { ExperimentPlan.of(it) }

    private fun runArgs(id: String, target: String?, rerun: Boolean) = buildList {
        add("experiment"); add("run"); add(id)
        if (!target.isNullOrBlank()) { add("--target"); add(target) }
        if (rerun) add("--rerun")
    }

    /** Starts the driver in the background (`--detach`) and follows the experiment. Returns the first state. */
    fun start(id: String, target: String?, rerun: Boolean = false): ExpAnswer<ExperimentStatus> {
        val answer = command(runArgs(id, target, rerun) + "--detach", timeoutMs = 15 * 60 * 1000) { ExperimentStatus.of(it) }
        if (answer.ok) { notifyChanged(); follow(id) }
        return answer
    }

    fun cancel(id: String): ExpAnswer<ExperimentStatus> =
        command(listOf("experiment", "cancel", id)) { ExperimentStatus.of(it) }.also { notifyChanged() }

    fun aggregate(id: String): ExpAnswer<ExperimentAggregateInfo> = command(listOf("experiment", "aggregate", id)) { j ->
        ExperimentAggregateInfo(j.string("aggregate"), j.string("run_id"), j.bool("reused") ?: false, j.int("runs") ?: 0, j.int("configurations") ?: 0)
    }.also { notifyChanged() }

    /**
     * `experiment export ID`, which also aggregates. [omitExperiment] and [runFormatV1] are the
     * options for an acadus-kb that does not read the bundle or the `acadus-run/2` format.
     */
    fun export(
        id: String, outcome: String?, statement: String?, omitExperiment: Boolean = false, runFormatV1: Boolean = false,
        indicator: ProgressIndicator? = null
    ): ExpAnswer<ExperimentExport> {
        val args = buildList {
            add("experiment"); add("export"); add(id)
            if (!outcome.isNullOrBlank()) add("--outcome=$outcome")
            if (!statement.isNullOrBlank()) add("--statement=$statement")
            if (omitExperiment) add("--omit-experiment")
            if (runFormatV1) { add("--run-format"); add("acadus-run/1") }
        }
        return command(args, timeoutMs = 5 * 60 * 1000, indicator = indicator) { j ->
            ExperimentExport(
                bundle = j.string("bundle"), directory = j.string("directory"),
                runs = j.int("runs") ?: 0, excluded = j.int("excluded") ?: 0, runFormat = j.string("run_format"),
                argv = (j["argv"] as? JsonArray).orEmpty().mapNotNull { (it as? kotlinx.serialization.json.JsonPrimitive)?.content },
                warnings = (j["warnings"] as? JsonArray).orEmpty().mapNotNull { (it as? kotlinx.serialization.json.JsonPrimitive)?.content }
            )
        }
    }

    // --- Following ---------------------------------------------------------------------------

    /** Experiment ids whose state file says something is in progress: a driver that has not ended, or runs queued or running. */
    fun experimentsInFlight(): List<String> {
        val dir = File(root() ?: return emptyList(), ".acadus/experiments")
        val files = dir.listFiles { f -> f.isFile && f.name.endsWith(".state.json") } ?: return emptyList()
        return files.mapNotNull { f ->
            val state = runCatching { kotlinx.serialization.json.Json.parseToJsonElement(f.readText()).jsonObject }.getOrNull() ?: return@mapNotNull null
            val invocation = state["invocation"] as? JsonObject
            val driverOpen = invocation != null && invocation.string("ended_at") == null && invocation.string("state") == "running"
            val active = (state["items"] as? JsonArray).orEmpty().any { (it as? JsonObject)?.string("state") in setOf("queued", "running") }
            if (driverOpen || active) f.name.removeSuffix(".state.json") else null
        }
    }

    /** Follows the experiments in [experimentsInFlight] that nobody follows; with [startTasks] false only finds them. */
    fun resumeInFlight(startTasks: Boolean = true): List<String> {
        if (!isAcadusExpRunner()) return emptyList()
        val found = experimentsInFlight().filter { it !in followed }
        if (startTasks) found.forEach { follow(it) }
        return found
    }

    fun resumeInFlightAsync() {
        if (!File(root() ?: return, ".acadus/experiments").isDirectory) return
        ApplicationManager.getApplication().executeOnPooledThread {
            if (!project.isDisposed) resumeInFlight(startTasks = true)
        }
    }

    /** Starts a background task that follows [id] until it is over. No-op when one already does. */
    fun follow(id: String) {
        if (!followed.add(id)) return
        object : Task.Backgroundable(project, "Acadus: experiment $id", true) {
            override fun run(indicator: ProgressIndicator) {
                try {
                    followToEnd(id, indicator)
                } finally {
                    followed.remove(id)
                }
            }
        }.queue()
    }

    /**
     * Polls `experiment status` until the experiment is not in progress, with the delays of
     * [RunWatcher.defaultPolicy]. Connection problems on a remote target are not failures: the
     * experiment goes on there, so the watch asks again, slowly. Any other failure counts, and
     * [PollPolicy.maxConsecutiveFailures] in a row end the watch (the experiment is left as it is).
     * Cancelling the indicator cancels the experiment, unless the project is closing: a closing
     * IDE leaves the driver running, which is what lets it outlive the IDE. Returns the last status.
     */
    fun followToEnd(id: String, indicator: ProgressIndicator, onStatus: (ExperimentStatus) -> Unit = {}): ExperimentStatus? {
        val exe = AcadusExpCli.resolve(project) ?: return null
        val policy = RunWatcher.defaultPolicy
        var delay = policy.initialMs
        var failures = 0
        var cancelSent = false
        var last: ExperimentStatus? = null
        while (true) {
            if (indicator.isCanceled && !cancelSent && !project.isDisposed && !ApplicationManager.getApplication().isDisposed) {
                cancelSent = true
                AcadusExpCli.run(exe.path, root(), listOf("experiment", "cancel", id), 120_000)
            }
            val r = AcadusExpCli.run(exe.path, root(), listOf("experiment", "status", id), 120_000)
            var connectionTrouble = false
            if (r.ok && r.json?.string("state") != null) {
                failures = 0
                val s = ExperimentStatus.of(r.json!!)
                if (last == null || s.counts != last.counts || s.state != last.state) {
                    indicator.text = "Experiment $id: ${ExperimentFormat.progress(s.counts)} runs ended"
                    onStatus(s)
                    notifyChanged()
                }
                last = s
                if (!s.inProgress) { notifyChanged(); return s }
            } else if (r.code in RunWatcher.CONNECTION_CODES) {
                connectionTrouble = true
                indicator.text2 = "Connection problem (${r.code}), the experiment is still running. Trying again."
            } else {
                failures++
                if (failures >= policy.maxConsecutiveFailures) return last
            }
            var left = delay
            while (left > 0) { Thread.sleep(minOf(left, 100L)); left -= 100L; if (indicator.isCanceled && !cancelSent) break }
            delay = policy.next(delay, connectionTrouble)
        }
    }

    private fun notifyChanged() {
        if (!project.isDisposed) project.messageBus.syncPublisher(AcadusEvents.TOPIC).experimentsChanged()
    }
}
