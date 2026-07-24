package com.jetbrains.acadus.adapters

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.ProcessOutput
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * Shared helper for invoking the Claude Code CLI headlessly (`claude -p ... --output-format json`).
 * Centralizes the invocation contract so callers can't accidentally omit `-p`, which launches an
 * interactive session instead of returning a single JSON result (see [ArsAdapter] history).
 */
object ClaudeCli {

    /** The `claude -p --output-format json` envelope; the callee's own reply lands in [result]. */
    @Serializable
    data class Result(
        @SerialName("is_error") val isError: Boolean = false,
        val result: String = ""
    )

    private val json = Json { ignoreUnknownKeys = true }

    fun buildCommand(
        cliPath: String,
        prompt: String,
        systemPrompt: String? = null,
        model: String? = null,
        tools: String? = null,
        workDirectory: String? = null,
        permissionMode: String? = null
    ): GeneralCommandLine {
        val args = mutableListOf(
            cliPath, "-p", prompt,
            "--output-format", "json", "--strict-mcp-config", "--no-session-persistence"
        )
        if (!systemPrompt.isNullOrBlank()) args += listOf("--system-prompt", systemPrompt)
        if (!model.isNullOrBlank()) args += listOf("--model", model)
        if (tools != null) args += listOf("--tools", tools)
        // e.g. "bypassPermissions" for a full agentic session (edits/bash/skills) with no prompts.
        if (!permissionMode.isNullOrBlank()) args += listOf("--permission-mode", permissionMode)

        val cmd = GeneralCommandLine(args).withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)
        if (workDirectory != null) cmd.withWorkDirectory(workDirectory)
        return cmd
    }

    fun parse(output: ProcessOutput): Result? =
        runCatching { json.decodeFromString<Result>(output.stdout.trim()) }.getOrNull()
}
