package com.jetbrains.acadus.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
data class RunRecord(
    @SerialName("producer_id") val producerId: String,
    val script: String? = null,
    val inputs: List<String> = emptyList(),
    val artifacts: List<ArtifactDecl> = emptyList(),
    @SerialName("exit_code") val exitCode: Int = 0,
    @SerialName("env_signature") val envSignature: EnvSignature? = null,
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
    val tests: List<ProducerTest> = emptyList()
)

@Serializable
data class EnvSignature(
    @SerialName("python_version") val pythonVersion: String? = null,
    @SerialName("interpreter_path") val interpreterPath: String? = null,
    @SerialName("deps_hash") val depsHash: String? = null
)
