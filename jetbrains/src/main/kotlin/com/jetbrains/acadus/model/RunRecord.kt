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
    val cancelled: Boolean = false
)

@Serializable
data class EnvSignature(
    @SerialName("python_version") val pythonVersion: String? = null,
    @SerialName("interpreter_path") val interpreterPath: String? = null,
    @SerialName("deps_hash") val depsHash: String? = null
)
