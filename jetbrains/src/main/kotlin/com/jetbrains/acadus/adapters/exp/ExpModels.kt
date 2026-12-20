package com.jetbrains.acadus.adapters.exp

import com.jetbrains.acadus.model.RunState
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/**
 * A run summary as acadus-exp prints it (`docs/cli.md`, "run"): the record's own field names,
 * with `target` as the target's name. Fields with no value are absent. [raw] keeps every key, so
 * a field a later acadus-exp adds (a scheduler's state, a pending reason) reaches [extraStatus]
 * without a change here.
 */
data class ExpRunSummary(
    val runId: String?,
    val producerId: String?,
    val state: String?,
    val exitCode: Int?,
    val target: String?,
    val jobId: String?,
    val durationMs: Long?,
    val timedOut: Boolean,
    val cancelled: Boolean,
    val record: String?,
    val stdoutFile: String?,
    val stderrFile: String?,
    val reason: String?,
    val code: String?,
    val warnings: List<String>,
    val raw: JsonObject
) {
    val isActive: Boolean get() = state == RunState.QUEUED || state == RunState.RUNNING

    /** A state that ends the wait: the run is over, or lost (it may finalize later, but nothing is running that this IDE can watch). */
    val isSettled: Boolean get() = state in RunState.TERMINAL || state == RunState.LOST

    /** What a scheduler says about the run beyond its state, as `key: value` pairs (see [extraStatus]). */
    val extraStatus: String? get() = extraStatus(raw)

    companion object {
        fun of(json: JsonObject): ExpRunSummary = ExpRunSummary(
            runId = json.string("run_id"),
            producerId = json.string("producer_id"),
            state = json.string("state"),
            exitCode = json.int("exit_code"),
            target = json.string("target"),
            jobId = json.string("job_id"),
            durationMs = json.long("duration_ms"),
            timedOut = json.bool("timed_out") ?: false,
            cancelled = json.bool("cancelled") ?: false,
            record = json.string("record"),
            stdoutFile = json.string("stdout_file"),
            stderrFile = json.string("stderr_file"),
            reason = json.string("reason"),
            code = json.string("code"),
            warnings = json.array("warnings")?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull }.orEmpty(),
            raw = json
        )

        /**
         * The keys of a run summary or a run record that describe a scheduler's view of the run
         * (a Slurm state, a pending reason), without naming them: any top-level key that contains
         * `slurm` or `pending` or starts with `scheduler_` (acadus-exp's `scheduler_state` and
         * `scheduler_detail`), and the same keys inside the record's `scheduler` object. Null when there are none. Used by the Runs tab.
         */
        fun extraStatus(json: JsonObject?): String? {
            if (json == null) return null
            val pairs = mutableListOf<String>()
            fun scan(obj: JsonObject) {
                for ((key, value) in obj) {
                    val k = key.lowercase()
                    if (!(k.contains("slurm") || k.contains("pending") || k.startsWith("scheduler_"))) continue
                    val text = (value as? JsonPrimitive)?.contentOrNull ?: continue
                    if (text.isNotBlank()) pairs += "${key.replace('_', ' ')}: $text"
                }
            }
            scan(json)
            (json["scheduler"] as? JsonObject)?.let { scan(it) }
            (json["target"] as? JsonObject)?.let { (it["scheduler"] as? JsonObject)?.let { s -> scan(s) } }
            return pairs.distinct().joinToString(", ").takeIf { it.isNotEmpty() }
        }
    }
}

/**
 * One entry of `targets list`: a name, whether it validated, the host (`local`, or the ssh alias),
 * scheduler, and environment kinds it names, and its problems.
 */
data class ExpTarget(
    val name: String,
    val valid: Boolean,
    val isDefault: Boolean,
    val host: String,
    val scheduler: String,
    val env: String,
    val problems: List<String>,
    /** The implicit `local` target acadus-exp uses when no target is configured; it is not listed by `targets list`. */
    val implicit: Boolean = false
) {
    /** `local, direct, venv`: what the target is made of. */
    val summary: String get() = listOf(host, scheduler, env).filter { it.isNotBlank() }.joinToString(", ")

    /** True for a target that runs on this machine. */
    val isLocal: Boolean get() = host == "local"
}

data class ExpTargetList(val targets: List<ExpTarget>, val default: String?, val problems: List<String>, val error: String? = null) {
    /** The target to preselect: the configured default, else the first valid one. */
    val preselected: ExpTarget? get() = targets.firstOrNull { it.name == default && it.valid } ?: targets.firstOrNull { it.valid }
}

/** One line of `targets check`: `{check, status: ok|warning|failed, message}`. */
data class ExpCheck(val check: String, val status: String, val message: String)

data class ExpTargetCheck(
    val target: String,
    val checks: List<ExpCheck>,
    val failed: Int,
    val warnings: Int,
    /** Set when the command itself failed (no such target, acadus-exp missing), with a message. */
    val error: String? = null
) {
    val ok: Boolean get() = error == null && failed == 0
}
