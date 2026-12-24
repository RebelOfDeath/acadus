package io.acadus.agents.claudecli

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.ProcessOutput
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement

/**
 * Helper of [ClaudeCliEngine] for invoking the Claude Code CLI headlessly (`claude -p ... --output-format json`).
 * Centralizes the invocation contract so the engine can't accidentally omit `-p`, which launches an
 * interactive session instead of returning a single JSON result. Internal to this package: every
 * other part of the plugin runs Claude Code through a job submitted to
 * [io.acadus.agents.AgentService]. A test guards that.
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
        val usage: Usage? = null,
        /** The answer to `--json-schema`. */
        @SerialName("structured_output") val structuredOutput: JsonElement? = null
    )

    @Serializable
    data class Usage(
        @SerialName("input_tokens") val inputTokens: Long? = null,
        @SerialName("output_tokens") val outputTokens: Long? = null,
        @SerialName("cache_read_input_tokens") val cacheReadTokens: Long? = null,
        @SerialName("cache_creation_input_tokens") val cacheCreationTokens: Long? = null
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
        /** `--bare` or `--safe-mode`: leaves out hooks, skills, plugins, MCP servers and CLAUDE.md files. */
        isolation: String? = null,
        effort: String? = null,
        extraArgs: List<String> = emptyList()
    ): GeneralCommandLine {
        val args = mutableListOf(
            cliPath, "-p", prompt,
            "--output-format", "json", "--strict-mcp-config", "--no-session-persistence"
        )
        if (isolation != null) args += isolation
        if (!systemPrompt.isNullOrBlank()) args += listOf("--system-prompt", systemPrompt)
        if (!model.isNullOrBlank()) args += listOf("--model", model)
        if (!effort.isNullOrBlank()) args += listOf("--effort", effort)
        if (tools != null) args += listOf("--tools", tools)
        // e.g. "bypassPermissions" for a full agentic session (edits/bash/skills) with no prompts.
        if (!permissionMode.isNullOrBlank()) args += listOf("--permission-mode", permissionMode)
        args += extraArgs

        val cmd = command(args)
        if (workDirectory != null) cmd.withWorkDirectory(workDirectory)
        return cmd
    }

    private fun command(args: List<String>): GeneralCommandLine =
        GeneralCommandLine(args).withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)

    /** The environment a command built here gives its process. */
    fun childEnvironment(cliPath: String): Map<String, String> = command(listOf(cliPath)).effectiveEnvironment

    /**
     * How a call without tools leaves the person's setup out, so that it sends little and nothing in the setup changes
     * the answer. `--bare` signs in with an API key only, so without one it is `--safe-mode`. The knowledge base decides
     * the same way (`kb/src/acadus_kb/providers/claude_cli.py`).
     */
    fun isolationFor(env: Map<String, String>): String =
        if (env["ANTHROPIC_API_KEY"]?.isNotBlank() == true) "--bare" else "--safe-mode"

    /** The command without the flags that an older Claude Code does not know, or null when it has none of them. */
    fun withoutLeanFlags(cmd: GeneralCommandLine): GeneralCommandLine? {
        val argv = listOf(cmd.exePath) + cmd.parametersList.list
        val plain = mutableListOf<String>()
        var i = 0
        while (i < argv.size) {
            when (val flag = argv[i]) {
                // The value of these two may look like a flag.
                "-p", "--system-prompt" -> plain += listOf(flag, argv.getOrElse(++i) { "" })
                "--effort", "--json-schema" -> i++
                "--bare", "--safe-mode" -> {}
                else -> plain += flag
            }
            i++
        }
        if (plain.size == argv.size) return null
        return command(plain).also { copy -> cmd.workDirectory?.let { copy.withWorkDirectory(it) } }
    }

    /** Whether a failed call was refused because Claude Code does not know one of those flags. */
    fun rejectedLeanFlag(output: String): Boolean = UNKNOWN_OPTION.find(output)?.groupValues?.get(1) in LEAN_FLAGS

    private val UNKNOWN_OPTION = Regex("unknown option '?(--[a-z-]+)")
    private val LEAN_FLAGS = setOf("--bare", "--safe-mode", "--effort", "--json-schema")

    fun parse(output: ProcessOutput): Result? =
        runCatching { json.decodeFromString<Result>(output.stdout.trim()) }.getOrNull()
}
