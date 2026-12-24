package io.acadus.agents.claudecli

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.CapturingProcessHandler
import com.intellij.execution.process.ProcessOutput
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.diagnostic.thisLogger
import io.acadus.agents.AgentCapability
import io.acadus.agents.AgentEngine
import io.acadus.agents.AgentEvent
import io.acadus.agents.AgentHandle
import io.acadus.agents.AgentJob
import io.acadus.agents.AgentPermissions
import io.acadus.agents.AgentKind
import io.acadus.agents.AgentOutput
import io.acadus.agents.AgentResult
import io.acadus.agents.AgentStatus
import io.acadus.agents.AgentUsage
import io.acadus.agents.CompletableAgentHandle
import io.acadus.agents.EngineStatus
import io.acadus.agents.McpServerConfig
import io.acadus.agents.PermissionProfile
import io.acadus.settings.AcadusSettings
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

/**
 * Runs jobs with the Claude Code CLI in headless print mode (`claude -p`).
 *
 * How a job becomes flags:
 * - the prompt, `--output-format json`, `--strict-mcp-config` and `--no-session-persistence` always
 * - `systemPrompt` as `--system-prompt`, the resolved model as `--model`
 * - a COMPLETION job gets `--tools ""`: no tool use at all. It also leaves out the person's setup (`--bare` with
 *   an API key in the environment, else `--safe-mode`), takes one turn, or up to four for a JSON answer, which
 *   arrives as a tool call, and passes its schema as `--json-schema`
 * - `effort` as `--effort`
 * - an AGENTIC job with EDIT_WORKSPACE or EDIT_AND_RUN gets `--permission-mode bypassPermissions`, which
 *   is what the template migration ran with. The jobs rely on their workspace being a copy or a
 *   branch. READ_ONLY adds nothing, so the CLI's headless default applies
 * - the profile's tool rules, as `--disallowedTools` (a deny rule holds in every permission mode, including
 *   bypassPermissions): READ_ONLY denies `Edit`, `Write`, `NotebookEdit` and `Bash`, EDIT_WORKSPACE denies
 *   `Bash`, EDIT_AND_RUN denies nothing ([profileDenies]). A job lifts a profile rule by allowing a tool of
 *   that name, so allowing `Bash(git status)` leaves `Bash` usable for that pattern ([deniedFor])
 * - explicit allowed and denied tools as `--allowedTools` and `--disallowedTools`
 * - MCP servers as `--mcp-config` with a JSON document (`--strict-mcp-config` keeps every other server out)
 * - limits as `--max-turns` and `--max-budget-usd`; the timeout is applied by the layer
 * - the workspace as the process's working directory
 *
 * An older Claude Code that does not know `--bare`, `--safe-mode`, `--effort` or `--json-schema` refuses the call
 * before it does anything. The call is then made again without them, and so are the later ones.
 *
 * `--output-format json` returns only a final envelope, so this engine emits its text and usage
 * events once, when the job ends, and does not claim the streaming capability.
 */
class ClaudeCliEngine : AgentEngine {

    override val id: String = ID

    override val capabilities: Set<AgentCapability> = setOf(
        AgentCapability.COMPLETION, AgentCapability.AGENTIC, AgentCapability.MCP, AgentCapability.CLAUDE_CODE_SKILLS
    )

    /** Programs that refused the lean flags. */
    private val plain = ConcurrentHashMap.newKeySet<String>()

    /** The environment of the child process, which decides between `--bare` and `--safe-mode`. A test replaces it. */
    internal var environment: (cli: String) -> Map<String, String> = ClaudeCli::childEnvironment

    override fun check(executable: String?): EngineStatus {
        val cli = executableFor(executable)

        val version = try {
            val cmd = GeneralCommandLine(cli, "--version")
                .withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)
            val output = CapturingProcessHandler(cmd).runProcess(VERSION_TIMEOUT_MS)
            val firstLine = output.stdout.lineSequence().firstOrNull { it.isNotBlank() }
                ?: output.stderr.lineSequence().firstOrNull { it.isNotBlank() }
            if (output.exitCode != 0 || firstLine == null) {
                return unavailable(null, "$cli not found on PATH")
            }
            firstLine.trim()
        } catch (e: Exception) {
            return unavailable(null, "$cli not found on PATH")
        }

        return try {
            val cmd = ClaudeCli.buildCommand(
                cli, "Reply with the single word OK and nothing else.", tools = "",
                isolation = ClaudeCli.isolationFor(environment(cli)), extraArgs = listOf("--max-turns", "1")
            )
            var output = CapturingProcessHandler(known(cmd)).runProcess(PROBE_TIMEOUT_MS)
            plainAfter(cmd, output)?.let { output = CapturingProcessHandler(it).runProcess(PROBE_TIMEOUT_MS) }
            if (output.isTimeout) {
                return unavailable(version, "$version, but a headless call timed out after ${PROBE_TIMEOUT_MS / 1000}s")
            }
            if (output.exitCode != 0) {
                val detail = output.stderr.ifBlank { output.stdout }.take(200)
                return unavailable(version, "$version, but a headless call failed (exit ${output.exitCode}): $detail")
            }
            val envelope = ClaudeCli.parse(output)
                ?: return unavailable(version, "$version, but returned an unparseable response: ${output.stdout.take(200)}")
            if (envelope.isError) {
                return unavailable(version, "$version, but returned an error: ${envelope.result.ifBlank { "unknown error" }.take(200)}")
            }
            EngineStatus(available = true, version = version, detail = "$version, and a headless call succeeded")
        } catch (e: Exception) {
            unavailable(version, "$version, but a headless call could not be run: ${e.message}")
        }
    }

    private fun unavailable(version: String?, reason: String) =
        EngineStatus(available = false, version = version, reason = reason)

    override fun submit(job: AgentJob, resolvedModel: String?): AgentHandle {
        val handle = CompletableAgentHandle(job.id)

        val command: GeneralCommandLine
        val current = AtomicReference<CapturingProcessHandler>()
        try {
            command = commandFor(job, resolvedModel)
            // Constructing the handler starts the process; a program that cannot start throws here.
            current.set(CapturingProcessHandler(known(command)))
        } catch (e: Exception) {
            thisLogger().info("claude-cli could not start for job ${job.id}: ${e.message}")
            handle.complete(
                AgentResult(
                    AgentStatus.FAILED,
                    error = "Claude Code invocation failed: ${e.message}",
                    engineUnavailable = true
                )
            )
            return handle
        }

        val cancelled = AtomicBoolean()
        handle.onCancel {
            cancelled.set(true)
            current.get().destroyProcess()
        }
        ApplicationManager.getApplication().executeOnPooledThread {
            try {
                var output = current.get().runProcess()
                val fallback = if (cancelled.get()) null else plainAfter(command, output)
                if (fallback != null) {
                    thisLogger().info("This version of Claude Code lacks a flag of the call. It runs without it.")
                    current.set(CapturingProcessHandler(fallback))
                    if (cancelled.get()) current.get().destroyProcess()
                    output = current.get().runProcess()
                }
                handle.complete(toResult(output, handle))
            } catch (e: Exception) {
                handle.complete(AgentResult(AgentStatus.FAILED, error = "Claude Code invocation failed: ${e.message}"))
            }
        }
        return handle
    }

    private fun known(command: GeneralCommandLine): GeneralCommandLine =
        (if (command.exePath in plain) ClaudeCli.withoutLeanFlags(command) else null) ?: command

    /**
     * The command to run after [output] said that the program does not know a flag. A call that started with the
     * flags before another one learned this is made again too.
     */
    private fun plainAfter(command: GeneralCommandLine, output: ProcessOutput): GeneralCommandLine? {
        if (output.exitCode == 0 || !ClaudeCli.rejectedLeanFlag(output.stderr)) return null
        val fallback = ClaudeCli.withoutLeanFlags(command) ?: return null
        plain.add(command.exePath)
        return fallback
    }

    private fun toResult(output: ProcessOutput, handle: CompletableAgentHandle): AgentResult {
        val envelope = ClaudeCli.parse(output)
        val usage = envelope?.let {
            AgentUsage(
                inputTokens = it.usage?.inputTokens,
                outputTokens = it.usage?.outputTokens,
                cacheReadTokens = it.usage?.cacheReadTokens,
                cacheCreationTokens = it.usage?.cacheCreationTokens,
                costUsd = it.totalCostUsd,
                turns = it.numTurns
            )
        }?.takeIf { it.inputTokens != null || it.outputTokens != null ||
            it.cacheReadTokens != null || it.cacheCreationTokens != null || it.costUsd != null || it.turns != null }
        usage?.let { handle.emit(AgentEvent.UsageUpdate(it)) }

        if (envelope != null && envelope.isError) {
            return AgentResult(
                AgentStatus.FAILED,
                error = envelope.result.ifBlank { "claude CLI reported an error" },
                usage = usage
            )
        }
        if (output.exitCode != 0) {
            val detail = output.stderr.ifBlank { output.stdout }
            return AgentResult(AgentStatus.FAILED, error = "claude CLI exited ${output.exitCode}: $detail", usage = usage)
        }
        if (envelope == null) {
            val detail = output.stderr.ifBlank { output.stdout }
            return AgentResult(AgentStatus.FAILED, error = "could not parse claude CLI output (exit ${output.exitCode}): $detail")
        }
        val text = envelope.structuredOutput?.toString() ?: envelope.result
        handle.emit(AgentEvent.Text(text))
        return AgentResult(AgentStatus.SUCCEEDED, text = text, usage = usage, transcript = null)
    }

    private fun executableFor(job: AgentJob): String = executableFor(job.executable)

    private fun executableFor(override: String?): String =
        override?.takeIf { it.isNotBlank() }
            ?: AcadusSettings.getInstance().state.claudeCliExecutablePath.ifBlank { "claude" }

    /** The command line for [job]. Public so tests can compare it with the flags each caller used before jobs existed. */
    fun commandFor(job: AgentJob, resolvedModel: String?): GeneralCommandLine {
        val completion = job.kind == AgentKind.COMPLETION
        val bypass = !completion && job.permissions.profile != PermissionProfile.READ_ONLY

        val extra = mutableListOf<String>()
        if (job.permissions.allowedTools.isNotEmpty()) extra += listOf("--allowedTools", job.permissions.allowedTools.joinToString(","))
        val denied = if (completion) job.permissions.deniedTools else deniedFor(job.permissions)
        if (denied.isNotEmpty()) extra += listOf("--disallowedTools", denied.joinToString(","))
        if (job.mcp.isNotEmpty()) extra += listOf("--mcp-config", mcpConfigJson(job.mcp))
        val schema = (job.output as? AgentOutput.JsonSchema)?.schema?.takeIf { completion }
        if (schema != null) extra += listOf("--json-schema", schema)
        val turns = job.limits.maxTurns ?: if (!completion) null else if (schema == null) 1 else STRUCTURED_ANSWER_TURNS
        if (turns != null) extra += listOf("--max-turns", turns.toString())
        job.limits.maxCostUsd?.let { extra += listOf("--max-budget-usd", it.toString()) }

        val cli = executableFor(job)
        return ClaudeCli.buildCommand(
            cliPath = cli,
            prompt = job.prompt,
            systemPrompt = job.systemPrompt,
            model = job.model?.takeIf { it.isNotBlank() } ?: resolvedModel?.takeIf { it.isNotBlank() },
            tools = if (completion) "" else null,
            workDirectory = job.workspace?.absolutePath,
            permissionMode = if (bypass) "bypassPermissions" else null,
            isolation = if (completion) ClaudeCli.isolationFor(environment(cli)) else null,
            effort = job.effort,
            extraArgs = extra
        )
    }

    /**
     * The tools an agentic job may not use: the profile's rules minus those the job allows by name, then
     * the job's own denied tools.
     */
    internal fun deniedFor(permissions: AgentPermissions): List<String> {
        val allowedNames = permissions.allowedTools.map { it.substringBefore('(').trim() }.toSet()
        return (profileDenies(permissions.profile).filter { it !in allowedNames } + permissions.deniedTools).distinct()
    }

    /** Tools each [PermissionProfile] denies in an agentic job. */
    internal fun profileDenies(profile: PermissionProfile): List<String> = when (profile) {
        PermissionProfile.READ_ONLY -> listOf("Edit", "Write", "NotebookEdit", "Bash")
        PermissionProfile.EDIT_WORKSPACE -> listOf("Bash")
        PermissionProfile.EDIT_AND_RUN -> emptyList()
    }

    /** The JSON document `--mcp-config` takes: `{"mcpServers": {name: {...}}}`. */
    internal fun mcpConfigJson(servers: List<McpServerConfig>): String {
        val entries = buildJsonObject {
            for (server in servers) {
                put(server.name, when (server) {
                    is McpServerConfig.Stdio -> buildJsonObject {
                        put("command", server.command)
                        put("args", JsonArray(server.args.map { JsonPrimitive(it) }))
                        if (server.env.isNotEmpty()) {
                            put("env", JsonObject(server.env.mapValues { JsonPrimitive(it.value) }))
                        }
                    }
                    is McpServerConfig.Http -> buildJsonObject {
                        put("type", "http")
                        put("url", server.url)
                    }
                })
            }
        }
        return buildJsonObject { put("mcpServers", entries) }.toString()
    }

    companion object {
        const val ID = "claude-cli"
        private const val VERSION_TIMEOUT_MS = 5_000
        private const val PROBE_TIMEOUT_MS = 60_000
        /** A JSON answer arrives as a tool call, which takes a turn, and one that misses the schema is made again. */
        private const val STRUCTURED_ANSWER_TURNS = 4
    }
}
