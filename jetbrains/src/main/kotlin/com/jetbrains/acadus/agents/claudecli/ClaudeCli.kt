package com.jetbrains.acadus.agents.claudecli

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.ProcessOutput
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * Helper of [ClaudeCliEngine] for invoking the Claude Code CLI headlessly (`claude -p ... --output-format json`).
 * Centralizes the invocation contract so the engine can't accidentally omit `-p`, which launches an
 * interactive session instead of returning a single JSON result. Internal to this package: every
 * other part of the plugin runs Claude Code through a job submitted to
 * [com.jetbrains.acadus.agents.AgentService]. A test guards that.
 */
internal object ClaudeCli {

    /** The `claude -p --output-format json` envelope; the callee's own reply lands in [result]. */
    @Serializable
    data class Result(
        @SerialName("is_error") val isError: Boolean = false,
        val result: String = "",
        @SerialName("session_id") val sessionId: String? = null,
        @SerialName("num_turns") val numTurns: Int? = null,
        @SerialName("total_cost_usd") val totalCostUsd: Double? = null,
        val usage: Usage? = null
    )

    @Serializable
    data class Usage(
        @SerialName("input_tokens") val inputTokens: Long? = null,
        @SerialName("output_tokens") val outputTokens: Long? = null
    )

    private val json = Json { ignoreUnknownKeys = true }

    fun buildCommand(
        cliPath: String,
        prompt: String,
        systemPrompt: String? = null,
        model: String? = null,
        tools: String? = null,
        workDirectory: String? = null,
        permissionMode: String? = null,
        extraArgs: List<String> = emptyList()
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
        args += extraArgs

        val cmd = GeneralCommandLine(args).withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)
        if (workDirectory != null) cmd.withWorkDirectory(workDirectory)
        return cmd
    }

    fun parse(output: ProcessOutput): Result? =
        runCatching { json.decodeFromString<Result>(output.stdout.trim()) }.getOrNull()
}
