package com.jetbrains.acadus.adapters.exp

import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.adapters.ProducerRunner
import com.jetbrains.acadus.adapters.RunRequest
import com.jetbrains.acadus.engine.AcadusEvents
import com.jetbrains.acadus.model.ExecutionResult
import com.jetbrains.acadus.model.RunState
import com.jetbrains.acadus.settings.AcadusSettings
import com.jetbrains.acadus.settings.RunnerKind
import java.io.File

/**
 * Runs a producer with acadus-exp: `acadus-exp -q run PRODUCER --detach`, then [RunWatcher] polls
 * `status` and streams `logs` until the run settles, and the final summary and the log files
 * become the [ExecutionResult] that propagation expects. The run record is acadus-exp's own, in
 * `.acadus/runs/`. Cancelling the indicator sends `cancel`. When acadus-exp is not found nothing
 * is run: the result carries [ExecutionResult.ACADUS_EXP_MISSING] and the caller says so.
 */
class AcadusExpRunner(private val project: Project, private val rootOverride: File? = null) : ProducerRunner {

    override val id: String get() = RunnerKind.ACADUS_EXP

    override fun run(request: RunRequest, indicator: ProgressIndicator): ExecutionResult {
        val producer = request.producer
        val root = rootOverride ?: File(project.basePath ?: return failure("No project base path"))
        val exe = AcadusExpCli.resolve(project) ?: return missing()

        indicator.text = "Running ${producer.id} with acadus-exp..."
        val started = System.currentTimeMillis()
        val args = buildList {
            add("run"); add(producer.id); add("--detach")
            request.target?.let { add("--target"); add(it) }
            for ((name, value) in request.params.toSortedMap()) { add("--param"); add("$name=$value") }
            request.seed?.let { add("--seed"); add(it.toString()) }
            executionTimeoutFor(exe.path, root, request)?.let { add("--timeout"); add(it.toString()) }
        }
        // `--detach` returns once the job has started; the first run of an environment may install it first.
        val begun = AcadusExpCli.run(exe.path, root, args, timeoutMs = START_TIMEOUT_MS, indicator = indicator)
        val json = begun.json
        val summary = json?.takeIf { it.string("run_id") != null }?.let { ExpRunSummary.of(it) }
        if (summary?.runId == null && indicator.isCanceled) {
            return ExecutionResult(1, "", "Cancelled", System.currentTimeMillis() - started, cancelled = true, runner = id)
        }
        if (summary?.runId == null) {
            // No run exists: an unknown producer or target, a held lock, a missing script, no answer at all.
            return ExecutionResult(
                1, "", begun.failureMessage() + begun.code?.let { " ($it)" }.orEmpty(),
                System.currentTimeMillis() - started, runner = id, failureCode = begun.code ?: "no-answer"
            )
        }
        val runId = summary.runId
        val monitor = project.service<RunMonitorService>()
        monitor.track(runId)
        try {
            publishRunsChanged()
            val watched = if (summary.isSettled) Watched(summary, "", "", false) else {
                RunWatcher(exe.path, root).await(
                    runId, indicator,
                    onState = { publishRunsChanged() },
                    onOutput = { _, text -> lastLine(text)?.let { indicator.text2 = it } },
                    onNotice = { notice -> indicator.text2 = notice.orEmpty() }
                )
            }
            publishRunsChanged()
            return toResult(root, watched, System.currentTimeMillis() - started)
        } finally {
            monitor.untrack(runId)
        }
    }

    /**
     * The execution timeout (Settings) as `--timeout`, for a target that runs on this machine. A
     * run that waits in a cluster queue for hours is not a hang, so a remote target gets none.
     */
    private fun executionTimeoutFor(executable: String, root: File, request: RunRequest): Int? {
        val seconds = AcadusSettings.getInstance().state.executionTimeoutSeconds.takeIf { it > 0 } ?: return null
        val list = TargetCatalog.parseList(AcadusExpCli.run(executable, root, listOf("targets", "list")))
        if (list.error != null) return null
        val name = request.target ?: request.producer.target ?: list.default
        val target = if (name == null) list.targets.firstOrNull { it.implicit } else list.targets.firstOrNull { it.name == name }
        return if (target != null && target.isLocal) seconds else null
    }

    private fun publishRunsChanged() {
        if (!project.isDisposed) project.messageBus.syncPublisher(AcadusEvents.TOPIC).runsChanged()
    }

    private fun lastLine(text: String): String? = text.lineSequence().lastOrNull { it.isNotBlank() }?.trim()?.take(120)

    private fun failure(message: String) = ExecutionResult(1, "", message, 0, runner = id)

    companion object {
        private const val START_TIMEOUT_MS = 15 * 60 * 1000

        const val MISSING_MESSAGE = "acadus-exp is the selected runner, but no acadus-exp executable was found. " +
            "Install it (${AcadusExpCli.INSTALL_COMMAND}) or choose the built-in runner in Settings > Tools > Acadus."

        fun missing() = ExecutionResult(
            1, "", MISSING_MESSAGE, 0, runner = RunnerKind.ACADUS_EXP, failureCode = ExecutionResult.ACADUS_EXP_MISSING
        )

        /**
         * Maps the end of a watch to the result propagation reads. `finished` is exit code 0; a
         * failed run keeps its exit code (1 when the record has none); a cancelled run is
         * `cancelled`; a lost run, or a watch that lost contact, is a failure that says so and
         * leaves the run as acadus-exp has it.
         */
        internal fun toResult(root: File, watched: Watched, elapsedMs: Long): ExecutionResult {
            val s = watched.summary
            val runner = RunnerKind.ACADUS_EXP
            if (s == null) {
                return ExecutionResult(
                    1, watched.stdout, watched.lostContact ?: "acadus-exp gave no answer for the run", elapsedMs,
                    runner = runner, failureCode = "no-answer"
                )
            }
            val outLog = readRunLog(root, s.stdoutFile)
            val errLog = readRunLog(root, s.stderrFile)
            val stdout = outLog?.second ?: watched.stdout
            var stderr = errLog?.second ?: watched.stderr
            val duration = s.durationMs ?: elapsedMs
            val note = when {
                watched.lostContact != null && !s.isSettled -> "Lost contact with run ${s.runId}: ${watched.lostContact}. The run was left as it is; Refresh status in the Runs tab shows where it stands."
                s.state == RunState.LOST -> "Run ${s.runId} is lost: its job is gone without a result."
                s.state == RunState.FAILED && stderr.isBlank() -> s.reason ?: "Run ${s.runId} failed."
                else -> null
            }
            if (note != null) stderr = if (stderr.isBlank()) note else "$stderr\n$note"
            val exit = when (s.state) {
                RunState.FINISHED -> 0
                else -> s.exitCode?.takeIf { it != 0 } ?: 1
            }
            return ExecutionResult(
                exitCode = exit,
                stdout = stdout,
                stderr = stderr,
                durationMs = duration,
                stdoutFilePath = outLog?.first?.absolutePath,
                stderrFilePath = errLog?.first?.absolutePath,
                timedOut = s.timedOut,
                cancelled = s.state == RunState.CANCELLED || (s.cancelled && s.state != RunState.FINISHED),
                runId = s.runId,
                runner = runner,
                state = s.state,
                failureCode = if (s.state == RunState.LOST) "lost" else null
            )
        }
    }
}
