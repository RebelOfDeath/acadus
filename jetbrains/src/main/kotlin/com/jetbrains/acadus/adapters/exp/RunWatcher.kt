package com.jetbrains.acadus.adapters.exp

import com.intellij.openapi.progress.ProgressIndicator
import com.jetbrains.acadus.model.RunState
import java.io.File

/** How often a run is asked for its state: [initialMs], growing by [factor] up to [maxMs]. */
data class PollPolicy(
    val initialMs: Long = 500,
    val maxMs: Long = 5_000,
    val factor: Double = 1.6,
    /** Consecutive polls that may fail (host unreachable, no answer) before the watch gives up. The run itself is left as it is. */
    val maxConsecutiveFailures: Int = 30,
    /**
     * The longest delay while the host cannot be reached (`host-unreachable`, `auth-failed`, `host-key`). Those polls do not
     * count as failures: the job keeps running on the host, so the watch keeps asking, slowly, until it answers or is cancelled.
     */
    val connectionMaxMs: Long = 30_000,
    /** How long a run that was asked to cancel may stay active before the watch stops waiting. */
    val cancelGraceMs: Long = 90_000
) {
    fun next(delayMs: Long, connectionTrouble: Boolean = false): Long =
        minOf(if (connectionTrouble) maxOf(maxMs, connectionMaxMs) else maxMs, maxOf(initialMs, (delayMs * factor).toLong()))
}

/** What a watch saw: the last summary (null if no poll ever answered), the text of both streams, and why it stopped early, if it did. */
class Watched(
    val summary: ExpRunSummary?,
    val stdout: String,
    val stderr: String,
    val cancelRequested: Boolean,
    /** Set when the watch stopped without the run settling: acadus-exp stopped answering. */
    val lostContact: String? = null
)

/**
 * Follows one acadus-exp run until it settles: polls `status RUN` with a growing delay, reads
 * the logs with `logs RUN --offset`, and sends `cancel RUN` once when the [ProgressIndicator] is
 * cancelled. The run keeps going when the watch gives up (the IDE closes, acadus-exp stops
 * answering): its handle is in `.acadus/jobs/`, and [RunMonitorService] picks it up again.
 */
class RunWatcher(
    private val executable: String,
    private val projectRoot: File,
    private val poll: PollPolicy = defaultPolicy
) {
    companion object {
        const val LOG_CHUNK = 65_536
        private const val COMMAND_TIMEOUT_MS = 120_000

        /** The codes of a command that could not reach the host of a remote target (`docs/remote.md`); the job is untouched. */
        val CONNECTION_CODES = setOf("host-unreachable", "auth-failed", "host-key")

        /** Replaces the policy of watches that start afterwards; for tests, which cannot wait seconds between polls. */
        @Volatile
        var defaultPolicy: PollPolicy = PollPolicy()
    }

    /**
     * Waits for [runId] to settle (`finished`, `failed`, `cancelled`, or `lost`). [onProgress]
     * gets each state change and each piece of log text, on the calling thread.
     */
    fun await(
        runId: String,
        indicator: ProgressIndicator,
        onState: (ExpRunSummary) -> Unit = {},
        onOutput: (stream: String, text: String) -> Unit = { _, _ -> },
        onNotice: (String?) -> Unit = {}
    ): Watched {
        val out = StringBuilder()
        val err = StringBuilder()
        var outOffset = 0L
        var errOffset = 0L
        var delay = poll.initialMs
        var failures = 0
        var cancelSent = false
        var cancelSentAt = 0L
        var last: ExpRunSummary? = null
        var lastState: String? = null
        var connectionTroubleShown = false

        fun drain(stderr: Boolean) {
            while (true) {
                val offset = if (stderr) errOffset else outOffset
                val args = buildList {
                    add("logs"); add(runId)
                    if (stderr) add("--stderr")
                    add("--offset"); add(offset.toString())
                    add("--limit"); add(LOG_CHUNK.toString())
                }
                val r = AcadusExpCli.run(executable, projectRoot, args, COMMAND_TIMEOUT_MS)
                if (!r.ok) return
                val text = r.string("text").orEmpty()
                val next = r.json?.long("next_offset") ?: (offset + text.toByteArray().size)
                if (text.isEmpty() || next <= offset) return
                if (stderr) { errOffset = next; err.append(text) } else { outOffset = next; out.append(text) }
                onOutput(if (stderr) "stderr" else "stdout", text)
                if (text.toByteArray().size < LOG_CHUNK) return
            }
        }

        while (true) {
            // The indicator is checked first, so a cancel during a sleep is sent at once.
            if (indicator.isCanceled && !cancelSent) {
                cancelSent = true
                cancelSentAt = System.currentTimeMillis()
                AcadusExpCli.run(executable, projectRoot, listOf("cancel", runId), COMMAND_TIMEOUT_MS)
            }
            val status = AcadusExpCli.run(executable, projectRoot, listOf("status", runId), COMMAND_TIMEOUT_MS)
            val json = status.json
            if (json != null && status.code == "run-not-found") {
                return Watched(last, out.toString(), err.toString(), cancelSent, lostContact = status.failureMessage())
            }
            // A run summary has a state; a failure line without one is a failed poll.
            val summary = json?.takeIf { it.string("state") != null }?.let { ExpRunSummary.of(it) }
            var connectionTrouble = false
            if (summary == null) {
                if (status.code in CONNECTION_CODES) {
                    // The host cannot be reached; the job keeps running there. Keep asking, and do not give up on the run.
                    connectionTrouble = true
                    onNotice("Connection problem (${status.code}), the job is still running. Trying again.")
                    if (cancelSent && System.currentTimeMillis() - cancelSentAt > poll.cancelGraceMs) {
                        return Watched(last, out.toString(), err.toString(), true, lostContact = "the host could not be reached to confirm the cancel (${status.code})")
                    }
                } else {
                    failures++
                    if (failures >= poll.maxConsecutiveFailures) {
                        return Watched(last, out.toString(), err.toString(), cancelSent, lostContact = status.failureMessage())
                    }
                }
            } else {
                if (connectionTroubleShown) onNotice(null)
                connectionTroubleShown = false
                failures = 0
                last = summary
                if (summary.state != lastState) {
                    lastState = summary.state
                    onState(summary)
                }
                drain(stderr = false)
                drain(stderr = true)
                if (summary.isSettled) return Watched(summary, out.toString(), err.toString(), cancelSent)
                if (cancelSent && System.currentTimeMillis() - cancelSentAt > poll.cancelGraceMs) {
                    return Watched(summary, out.toString(), err.toString(), true, lostContact = "the run did not stop after it was asked to cancel")
                }
            }
            if (connectionTrouble) connectionTroubleShown = true
            delay = sleep(delay, indicator, cancelSent, connectionTrouble)
        }
    }

    /** Sleeps [delay] ms in short steps (a new cancel ends the sleep); returns the delay for the next round. */
    private fun sleep(delay: Long, indicator: ProgressIndicator, cancelSent: Boolean, connectionTrouble: Boolean): Long {
        var left = delay
        while (left > 0) {
            if (indicator.isCanceled && !cancelSent) break
            val step = minOf(left, 100L)
            Thread.sleep(step)
            left -= step
        }
        return poll.next(delay, connectionTrouble)
    }
}

/** Reads a log file the record names, from `.acadus/runs/`, or null. */
internal fun readRunLog(projectRoot: File, name: String?): Pair<File, String>? {
    if (name.isNullOrBlank() || name.contains('/') || name.contains('\\')) return null
    val file = File(projectRoot, ".acadus/runs/$name")
    if (!file.isFile) return null
    return file to file.readText()
}

/** The state of a settled summary as the lifecycle names it; used by the Runs tab and notifications. */
internal fun describeState(state: String?): String = when (state) {
    RunState.FINISHED -> "finished"
    RunState.FAILED -> "failed"
    RunState.CANCELLED -> "cancelled"
    RunState.LOST -> "lost"
    RunState.RUNNING -> "running"
    RunState.QUEUED -> "queued"
    else -> state ?: "unknown"
}
