package com.jetbrains.acadus.model

data class ExecutionResult(
    val exitCode: Int,
    val stdout: String,
    val stderr: String,
    val durationMs: Long,
    val stdoutFilePath: String? = null,
    val stderrFilePath: String? = null,
    // The process was killed, so [exitCode] says nothing about the script itself.
    val timedOut: Boolean = false,
    val cancelled: Boolean = false
) {
    val succeeded: Boolean get() = exitCode == 0 && !timedOut && !cancelled
}
