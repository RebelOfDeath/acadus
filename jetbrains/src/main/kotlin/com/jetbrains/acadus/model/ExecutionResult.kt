package com.jetbrains.acadus.model

data class ExecutionResult(
    val exitCode: Int,
    val stdout: String,
    val stderr: String,
    val durationMs: Long,
    val stdoutFilePath: String? = null,
    val stderrFilePath: String? = null
)
