package io.acadus.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.Transient
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/**
 * A run record, version 2 of the format specified in acadus-exp's `docs/agents/exp/run-format.md`. A file
 * without `schema_version` is version 1; every field it has keeps its name, and the fields added
 * since read with the defaults below, so the same class decodes both. [RunRecords] reads a file
 * (which also fills what needs the file name) and writes it back atomically.
 */
@Serializable
data class RunRecord(
    /** The version of the model (always 2); a file's own version is `RunRecords.readVersion`. */
    @SerialName("schema_version") val schemaVersion: Int = RunRecords.SCHEMA_VERSION,
    @SerialName("producer_id") val producerId: String,
    val script: String? = null,
    val inputs: List<String> = emptyList(),
    val artifacts: List<ArtifactDecl> = emptyList(),
    /**
     * Left out of the file while the run is `queued` or `running`, and for a command that never
     * started. A version 1 record without it reads as 0 ([RunRecords.parse] fills that in).
     */
    @SerialName("exit_code") val exitCode: Int? = null,
    /** Kept for readers of version 1. A version 2 writer leaves out `interpreter_path`, which is not part of the fingerprint any more. */
    @SerialName("env_signature") val envSignature: EnvSignature? = null,
    /** When the run was created (its id's time); in version 1 this was the start. */
    val timestamp: String? = null,
    @SerialName("duration_ms") val durationMs: Long? = null,
    @SerialName("stdout_file") val stdoutFile: String? = null,
    @SerialName("stderr_file") val stderrFile: String? = null,
    @SerialName("timed_out") val timedOut: Boolean = false,
    val cancelled: Boolean = false,
    /**
     * The record's stable id: the file prefix `<producer id>-<UTC time to the millisecond>`.
     * Records written before it existed (and by the Python helper) have none; their file name
     * stands in for it.
     */
    @SerialName("run_id") val runId: String? = null,
    /** The fingerprint as it stood right after this run, so a later run of the producer cannot change it. */
    @SerialName("inputs_hash") val inputsHash: String? = null,
    @SerialName("outputs_hash") val outputsHash: Map<String, String> = emptyMap(),
    /** The full `HEAD` object id (not the seven-character form of `graph.json`), null outside git. */
    @SerialName("produced_at_commit") val producedAtCommit: String? = null,
    @SerialName("produced_at") val producedAt: String? = null,
    @SerialName("produced_dirty") val producedDirty: Boolean = false,
    /** False for a project that is not under git. Older records read as true. */
    @SerialName("in_git") val inGit: Boolean = true,
    /**
     * Where the commit and dirty flag came from, when the repository that holds the producer's
     * script is not the project root's own: that repository's folder relative to the project root.
     */
    @SerialName("repo_root") val repoRoot: String? = null,
    /** The producer's `tests` declaration as the manifest had it when the run started; an export reads it from here. */
    val tests: List<ProducerTest> = emptyList(),

    // Added in version 2.

    /** `built-in` for this plugin, `acadus-exp` for acadus-exp. */
    val runner: String = RunRecords.BUILT_IN,
    /** One of [RunState]; a version 1 record's state is derived from `cancelled`, `timed_out`, and `exit_code`. */
    val state: String = RunState.derive(exitCode ?: 0, timedOut, cancelled),
    @SerialName("state_history") val stateHistory: List<StateEntry> = emptyList(),
    /** Which rules produced [inputsHash]: 1 for a version 1 record, 2 otherwise. */
    @SerialName("fingerprint_version") val fingerprintVersion: Int = 2,
    /** The resolved target of an acadus-exp run (host, scheduler, environment, each `{kind, ...}`); the built-in runner has none. */
    val target: JsonObject? = null,
    @SerialName("job_id") val jobId: String? = null,
    val command: List<String>? = null,
    val cwd: String? = null,
    @SerialName("host_name") val hostName: String? = null,
    val params: JsonObject? = null,
    val seed: Long? = null,
    @SerialName("experiment_id") val experimentId: String? = null,
    /** What the inputs hash holds in place of the interpreter's path; a version 1 record's comes from its [envSignature]. */
    @SerialName("environment_identity") val environmentIdentity: EnvironmentIdentity? = RunRecords.identityFromSignature(envSignature),
    @SerialName("stdout_hash") val stdoutHash: String? = null,
    @SerialName("stderr_hash") val stderrHash: String? = null,
    /** Hash of the dirty patch: present exactly when [producedDirty] and the patch could be computed. */
    @SerialName("patch_hash") val patchHash: String? = null,
    @SerialName("started_at") val startedAt: String? = null,
    @SerialName("ended_at") val endedAt: String? = null,

    /** Keys this version does not know, kept so a rewrite does not lose them. Filled by [RunRecords.parse]. */
    @Transient val extra: Map<String, JsonElement> = emptyMap()
) {
    /** True for a run that ended in `finished`, the runs whose outputs a later step may rely on. */
    val isFinished: Boolean get() = state == RunState.FINISHED
}

@Serializable
data class EnvSignature(
    @SerialName("python_version") val pythonVersion: String? = null,
    @SerialName("interpreter_path") val interpreterPath: String? = null,
    @SerialName("deps_hash") val depsHash: String? = null
)

/** One entry of `state_history`: a state and the ISO-8601 UTC instant the run entered it. */
@Serializable
data class StateEntry(val state: String, val at: String)

/**
 * `{kind, identity, details?}`: what a run's environment is, without a machine path. Only [kind]
 * and [identity] enter the inputs hash; [details] is informational and never hashed or exported.
 */
@Serializable
data class EnvironmentIdentity(
    val kind: String,
    val identity: String,
    val details: JsonObject? = null
)

/** The lifecycle states of a run (`docs/agents/exp/run-format.md`, "Lifecycle"). */
object RunState {
    const val QUEUED = "queued"
    const val RUNNING = "running"
    const val FINISHED = "finished"
    const val FAILED = "failed"
    const val CANCELLED = "cancelled"
    const val LOST = "lost"

    val ALL = listOf(QUEUED, RUNNING, FINISHED, FAILED, CANCELLED, LOST)
    val TERMINAL = setOf(FINISHED, FAILED, CANCELLED)

    private val TRANSITIONS = mapOf(
        QUEUED to setOf(RUNNING, FAILED, CANCELLED, LOST),
        RUNNING to setOf(FINISHED, FAILED, CANCELLED, LOST),
        LOST to setOf(FINISHED, FAILED, CANCELLED),
        FINISHED to emptySet(),
        FAILED to emptySet(),
        CANCELLED to emptySet()
    )

    /** Whether a run in [from] may move to [to]. A move to the state a run is already in is refused. */
    fun canMove(from: String, to: String): Boolean = TRANSITIONS[from]?.contains(to) == true

    /** The state of a run that has ended, as a version 1 record implies it. */
    fun derive(exitCode: Int, timedOut: Boolean, cancelled: Boolean): String = when {
        cancelled -> CANCELLED
        timedOut || exitCode != 0 -> FAILED
        else -> FINISHED
    }
}
