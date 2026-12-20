package com.jetbrains.acadus.adapters.exp

import com.intellij.openapi.components.Service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.engine.AcadusEvents
import com.jetbrains.acadus.model.RunState
import com.jetbrains.acadus.settings.AcadusRunnerSettings
import com.jetbrains.acadus.settings.RunnerKind
import com.jetbrains.acadus.ui.AcadusNotifications
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/**
 * Keeps track of acadus-exp runs that are in flight, so that they outlive the IDE. A run started
 * from the IDE is followed by the Regenerate task that started it; one that was still running when
 * the IDE closed (or that was started from a terminal) is found again on project open in
 * `.acadus/jobs/` and followed by a background task of its own, with Cancel in the task view.
 * Whatever ends while no Regenerate is waiting for it is reported in a notification, which offers
 * to propagate the outputs of a finished run: nothing is written into the manuscript unasked.
 */
@Service(Service.Level.PROJECT)
class RunMonitorService(private val project: Project) {

    private val tracked = ConcurrentHashMap.newKeySet<String>()

    /** Marks [runId] as followed by someone; false when it already was. */
    fun track(runId: String): Boolean = tracked.add(runId)

    fun untrack(runId: String) { tracked.remove(runId) }

    fun isTracked(runId: String): Boolean = runId in tracked

    private fun root(): File? = project.basePath?.let { File(it) }

    /** True when `.acadus/jobs/` holds the handle of at least one run: the cheap test before any process is started. */
    fun hasJobFiles(): Boolean {
        val dir = File(root() ?: return false, ".acadus/jobs")
        return dir.listFiles { f -> f.isFile && f.name.endsWith(".json") }?.isNotEmpty() == true
    }

    /**
     * The runs acadus-exp says are in progress (`runs --active`, which also finalizes the ones
     * that ended). Empty when acadus-exp is not the runner or not installed,
     * or does not answer; [problem] then says why when asked.
     */
    fun activeRuns(): List<ExpRunSummary> = queryActive().first

    private fun queryActive(): Pair<List<ExpRunSummary>, String?> {
        if (AcadusRunnerSettings.getInstance(project).runner() != RunnerKind.ACADUS_EXP) return emptyList<ExpRunSummary>() to null
        val exe = AcadusExpCli.resolve(project) ?: return emptyList<ExpRunSummary>() to "acadus-exp is not installed"
        // `runs --active` lists what is in flight after finalizing the runs that ended. An acadus-exp without
        // `--active` rejects it with a usage error and no JSON line; `status` with no run says the same then.
        var r = AcadusExpCli.run(exe.path, root(), listOf("runs", "--active", "--limit", "0"))
        if (r.json == null && r.startError == null && !r.timedOut) r = AcadusExpCli.run(exe.path, root(), listOf("status"))
        if (!r.ok) return emptyList<ExpRunSummary>() to r.failureMessage()
        val runs = (r.json?.array("runs")).orEmpty().mapNotNull { (it as? kotlinx.serialization.json.JsonObject)?.let { o -> ExpRunSummary.of(o) } }
        return runs to null
    }

    /**
     * Finds the runs that are queued or running and that nobody follows yet, and (with
     * [startTasks]) starts a background task for each. Returns them. A `lost` run is shown by the
     * Runs tab and not followed: nothing is running that this IDE could watch.
     */
    fun resumeInFlight(startTasks: Boolean = true): List<ExpRunSummary> {
        if (!hasJobFiles()) return emptyList()
        val resumed = activeRuns().filter { it.isActive && it.runId != null && it.runId !in tracked }
        if (startTasks) resumed.forEach { startTask(it) }
        notifyChanged()
        return resumed
    }

    /** Looks for runs to resume on a pooled thread, so that opening a project never waits for acadus-exp. */
    fun resumeInFlightAsync() {
        if (!hasJobFiles()) return
        com.intellij.openapi.application.ApplicationManager.getApplication().executeOnPooledThread {
            if (!project.isDisposed) resumeInFlight(startTasks = true)
        }
    }

    private fun startTask(summary: ExpRunSummary) {
        val runId = summary.runId ?: return
        if (!track(runId)) return
        object : Task.Backgroundable(project, "Acadus: run $runId (${summary.state})", true) {
            override fun run(indicator: ProgressIndicator) {
                try {
                    followToEnd(runId, indicator, summary)
                } finally {
                    untrack(runId)
                }
            }
        }.queue()
    }

    /**
     * Follows [runId] until it settles, cancelling it when [indicator] is cancelled, and reports
     * the end. Returns what the watch saw. Public so that a test can run it without a task.
     */
    fun followToEnd(runId: String, indicator: ProgressIndicator, first: ExpRunSummary? = null): Watched? {
        val exe = AcadusExpCli.resolve(project) ?: return null
        val root = root() ?: return null
        indicator.text = "Run $runId"
        val watched = RunWatcher(exe.path, root).await(
            runId, indicator,
            onState = { s ->
                indicator.text = "Run $runId: ${describeState(s.state)}"
                notifyChanged()
            },
            onOutput = { _, text -> text.lineSequence().lastOrNull { it.isNotBlank() }?.trim()?.take(120)?.let { indicator.text2 = it } },
            onNotice = { notice -> indicator.text2 = notice.orEmpty() }
        )
        notifyChanged()
        val summary = watched.summary ?: first
        if (summary != null) AcadusNotifications.notifyResumedRunEnded(project, summary, watched.lostContact)
        return watched
    }

    /** Asks acadus-exp to cancel [runId]; the summary it printed, or null when it did not answer. */
    fun cancel(runId: String): ExpRunSummary? = single(listOf("cancel", runId))

    /** `status RUN`, which also finalizes a run that ended. */
    fun refresh(runId: String): ExpRunSummary? = single(listOf("status", runId)).also { notifyChanged() }

    private fun single(args: List<String>): ExpRunSummary? {
        val exe = AcadusExpCli.resolve(project) ?: return null
        val r = AcadusExpCli.run(exe.path, root(), args, timeoutMs = 120_000)
        return r.json?.takeIf { it.string("state") != null }?.let { ExpRunSummary.of(it) }
    }

    private fun notifyChanged() {
        if (!project.isDisposed) project.messageBus.syncPublisher(AcadusEvents.TOPIC).runsChanged()
    }

    /** True while a run is queued or running according to the record files, without starting a process. */
    fun hasActiveRecords(): Boolean {
        val dir = File(root() ?: return false, ".acadus/runs")
        return dir.listFiles { f -> f.name.endsWith(".json") }?.any { f ->
            runCatching { com.jetbrains.acadus.model.RunRecords.parse(f.readText(), f.nameWithoutExtension).state in listOf(RunState.QUEUED, RunState.RUNNING) }.getOrDefault(false)
        } == true
    }
}
