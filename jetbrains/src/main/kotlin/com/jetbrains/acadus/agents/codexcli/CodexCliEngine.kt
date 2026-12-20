package com.jetbrains.acadus.agents.codexcli

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.CapturingProcessHandler
import com.intellij.execution.process.ProcessAdapter
import com.intellij.execution.process.ProcessEvent
import com.intellij.execution.process.ProcessOutputTypes
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.diagnostic.thisLogger
import com.intellij.openapi.util.Key
import com.jetbrains.acadus.agents.AgentCapability
import com.jetbrains.acadus.agents.AgentEngine
import com.jetbrains.acadus.agents.AgentEvent
import com.jetbrains.acadus.agents.AgentHandle
import com.jetbrains.acadus.agents.AgentJob
import com.jetbrains.acadus.agents.AgentKind
import com.jetbrains.acadus.agents.AgentResult
import com.jetbrains.acadus.agents.AgentStatus
import com.jetbrains.acadus.agents.AgentUsage
import com.jetbrains.acadus.agents.CompletableAgentHandle
import com.jetbrains.acadus.agents.EngineStatus
import com.jetbrains.acadus.agents.McpServerConfig
import com.jetbrains.acadus.agents.PermissionProfile
import com.jetbrains.acadus.agents.SchemaPrompt
import com.jetbrains.acadus.settings.AcadusSettings
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.longOrNull
import java.io.File
import java.io.IOException
import java.nio.file.Files

/**
 * Runs jobs with the OpenAI Codex CLI in non-interactive mode (`codex exec`), so a ChatGPT
 * subscription can run them. Written against codex-cli 0.157.1, the release acadus-kb's `codex-cli`
 * provider was checked on, and follows the way that provider calls it.
 *
 * How a job becomes a command line:
 * - `codex exec --json --ephemeral --skip-git-repo-check --color never`: JSONL events on stdout, no
 *   session files kept (a transcript would hold the prompt), and no need for the workspace to be a
 *   Git repository (shadow copies are not)
 * - the prompt on stdin (`-` as the prompt argument), so a long prompt is not an argument and does not
 *   show in the process list. Codex has no system prompt flag, so a system prompt goes first in the same
 *   text, followed by a blank line. A job with a JSON Schema gets an instruction to reply in JSON
 *   ([SchemaPrompt]); `--output-schema` takes only OpenAI strict schemas, so the engine does not use it
 *   and the layer validates the reply
 * - `--model` from the job or the role
 * - the sandbox from the permission profile ([sandboxFor]): READ_ONLY `--sandbox read-only`,
 *   EDIT_WORKSPACE `--sandbox workspace-write` (writes confined to the workspace, no network),
 *   EDIT_AND_RUN `--sandbox danger-full-access`. Codex runs `exec` without asking for approval, so
 *   the sandbox is the whole limit. It cannot deny a tool by name: a non-READ_ONLY job with denied tools
 *   fails instead of running with a rule that is not enforced, and allowed tools are ignored
 * - `-C` and the process directory: the job's workspace, else a fresh empty directory
 * - a COMPLETION job runs in the read-only sandbox with the shell tool and web search switched off
 * - MCP servers as `-c mcp_servers.<name>.…` overrides. Servers in the user's own `config.toml` stay
 *   available, since `--ignore-user-config` would also drop the user's model provider settings
 *
 * Events are read as they arrive, so the engine claims the streaming capability. Skills are a Claude
 * Code feature, so it does not claim CLAUDE_CODE_SKILLS, and a job that needs them fails with the
 * layer's message that names the missing capability.
 */
class CodexCliEngine : AgentEngine {

    override val id: String = ID

    override val capabilities: Set<AgentCapability> = setOf(
        AgentCapability.COMPLETION, AgentCapability.AGENTIC, AgentCapability.MCP, AgentCapability.STREAMING
    )

    override fun check(executable: String?): EngineStatus {
        val cli = executableFor(executable)
        val version = try {
            val output = CapturingProcessHandler(GeneralCommandLine(cli, "--version").console()).runProcess(VERSION_TIMEOUT_MS)
            val line = firstLine(output.stdout) ?: firstLine(output.stderr)
            if (output.exitCode != 0 || line == null) return unavailable(null, "$cli not found on PATH")
            line
        } catch (e: Exception) {
            return unavailable(null, "$cli not found on PATH")
        }

        return try {
            val output = CapturingProcessHandler(GeneralCommandLine(cli, "login", "status").console()).runProcess(LOGIN_TIMEOUT_MS)
            val said = firstLine(output.stdout) ?: firstLine(output.stderr)
            when {
                output.isTimeout -> unavailable(version, "$version, but `codex login status` timed out after ${LOGIN_TIMEOUT_MS / 1000}s")
                output.exitCode == 0 -> EngineStatus(true, version = version, detail = "$version, ${said?.replaceFirstChar { it.lowercase() } ?: "logged in"}")
                // A release without the subcommand cannot tell; the job reports a login problem itself.
                said != null && UNKNOWN_SUBCOMMAND.containsMatchIn(said) -> EngineStatus(true, version = version, detail = "$version (login not checked)")
                else -> unavailable(version, "$version, but not logged in${said?.let { ": $it" }.orEmpty()}. Run `codex login`")
            }
        } catch (e: Exception) {
            unavailable(version, "$version, but `codex login status` could not be run: ${e.message}")
        }
    }

    private fun unavailable(version: String?, reason: String) = EngineStatus(false, version = version, reason = reason)

    override fun submit(job: AgentJob, resolvedModel: String?): AgentHandle {
        val handle = CompletableAgentHandle(job.id)

        refusal(job)?.let {
            handle.complete(AgentResult(AgentStatus.FAILED, error = it))
            return handle
        }

        val scratch: File? = if (job.kind == AgentKind.COMPLETION || job.workspace == null) {
            try {
                Files.createTempDirectory("acadus-codex-").toFile()
            } catch (e: IOException) {
                handle.complete(AgentResult(AgentStatus.FAILED, error = "Codex invocation failed: could not create a working directory: ${e.message}"))
                return handle
            }
        } else null
        val workDir = if (scratch != null && job.kind == AgentKind.COMPLETION) scratch else job.workspace ?: scratch!!

        val processHandler = try {
            // Constructing the handler starts the process; a program that cannot start throws here.
            CapturingProcessHandler(commandFor(job, resolvedModel, workDir))
        } catch (e: Exception) {
            scratch?.deleteRecursively()
            thisLogger().info("codex-cli could not start for job ${job.id}: ${e.message}")
            handle.complete(AgentResult(AgentStatus.FAILED, error = "Codex invocation failed: ${e.message}", engineUnavailable = true))
            return handle
        }

        val parser = EventParser(handle, workDir)
        processHandler.addProcessListener(object : ProcessAdapter() {
            override fun onTextAvailable(event: ProcessEvent, outputType: Key<*>) {
                if (outputType == ProcessOutputTypes.STDOUT) parser.feed(event.text)
            }
        })
        handle.onCancel { processHandler.destroyProcess() }

        val stdin = promptFor(job)
        ApplicationManager.getApplication().executeOnPooledThread {
            // The scratch directory goes before the result is published, so nothing is left once the job has ended.
            val result = try {
                // Codex waits for end of input before it starts, so the pipe is always closed.
                try {
                    processHandler.process.outputStream.use { it.write(stdin.toByteArray(Charsets.UTF_8)) }
                } catch (_: IOException) {
                    // The program exited without reading its input; its output says why.
                }
                val output = processHandler.runProcess()
                parser.finish()
                parser.result(output.exitCode, output.stderr)
            } catch (e: Exception) {
                AgentResult(AgentStatus.FAILED, error = "Codex invocation failed: ${e.message}")
            }
            scratch?.deleteRecursively()
            handle.complete(result)
        }
        return handle
    }

    /** Why the job cannot run on this engine as the caller meant it, or null. */
    private fun refusal(job: AgentJob): String? {
        if (job.kind == AgentKind.AGENTIC && job.permissions.profile != PermissionProfile.READ_ONLY && job.permissions.deniedTools.isNotEmpty()) {
            return "codex-cli limits a job with a sandbox only and cannot deny tools by name, so it does not run a " +
                "job with denied tools (${job.permissions.deniedTools.joinToString()}). Use another engine or drop the rule."
        }
        job.mcp.firstOrNull { !BARE_KEY.matches(it.name) }?.let {
            return "codex-cli needs MCP server names of letters, digits, '-' and '_'; \"${it.name}\" is not one."
        }
        return null
    }

    /** The text sent on stdin: the system prompt, the prompt, and the schema instruction. */
    internal fun promptFor(job: AgentJob): String {
        val body = if (job.systemPrompt.isNullOrBlank()) job.prompt else "${job.systemPrompt}\n\n${job.prompt}"
        return SchemaPrompt.append(body, job) ?: body
    }

    /** The command line for [job], run in [workDir]. Public so tests can pin the flags. */
    fun commandFor(job: AgentJob, resolvedModel: String?, workDir: File): GeneralCommandLine {
        val completion = job.kind == AgentKind.COMPLETION
        val args = mutableListOf(
            executableFor(job.executable), "exec", "--json", "--ephemeral", "--skip-git-repo-check", "--color", "never",
            "--sandbox", if (completion) "read-only" else sandboxFor(job.permissions.profile),
            "-C", workDir.absolutePath
        )
        val model = job.model?.takeIf { it.isNotBlank() } ?: resolvedModel?.takeIf { it.isNotBlank() }
        if (model != null) args += listOf("--model", model)
        if (completion) args += listOf("-c", "features.shell_tool=false", "-c", "web_search=\"disabled\"")
        for (server in job.mcp) args += mcpOverrides(server)
        args += "-"
        return GeneralCommandLine(args).console().withWorkDirectory(workDir)
    }

    /** `-c mcp_servers.<name>.<key>=<TOML value>` for each setting of [server]. */
    internal fun mcpOverrides(server: McpServerConfig): List<String> {
        val prefix = "mcp_servers.${server.name}"
        return when (server) {
            is McpServerConfig.Stdio -> buildList {
                add("-c"); add("$prefix.command=${toml(server.command)}")
                if (server.args.isNotEmpty()) { add("-c"); add("$prefix.args=${server.args.joinToString(", ", "[", "]") { toml(it) }}") }
                if (server.env.isNotEmpty()) {
                    add("-c")
                    add("$prefix.env=${server.env.entries.joinToString(", ", "{ ", " }") { (k, v) -> "${tomlKey(k)} = ${toml(v)}" }}")
                }
            }
            is McpServerConfig.Http -> listOf("-c", "$prefix.url=${toml(server.url)}")
        }
    }

    private fun executableFor(override: String?): String =
        override?.takeIf { it.isNotBlank() } ?: AcadusSettings.getInstance().state.codexExecutablePath.ifBlank { "codex" }

    private fun GeneralCommandLine.console() = withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)

    /**
     * Reads `codex exec --json` output: one JSON event per line. A line that is not JSON (a stray
     * warning) is skipped. The final text is the last `agent_message` item.
     */
    private class EventParser(private val handle: CompletableAgentHandle, private val workDir: File) {
        private val json = Json { ignoreUnknownKeys = true }
        private val pending = StringBuilder()
        private val started = mutableSetOf<String>()
        private val changed = linkedSetOf<String>()
        private var lastMessage: String? = null
        private var turnCompleted = false
        private var failure: String? = null
        private var threadSeen = false
        private var input = 0L
        private var output = 0L
        private var haveUsage = false

        @Synchronized
        fun feed(text: String) {
            pending.append(text)
            while (true) {
                val newline = pending.indexOf("\n")
                if (newline < 0) return
                val line = pending.substring(0, newline)
                pending.delete(0, newline + 1)
                handleLine(line)
            }
        }

        @Synchronized
        fun finish() {
            if (pending.isNotBlank()) handleLine(pending.toString())
            pending.clear()
        }

        private fun handleLine(raw: String) {
            val line = raw.trim()
            if (!line.startsWith("{")) return
            val event = runCatching { json.parseToJsonElement(line) as? JsonObject }.getOrNull() ?: return
            when (event.string("type")) {
                "thread.started" -> threadSeen = true
                "item.started" -> (event["item"] as? JsonObject)?.let { onItem(it, completed = false) }
                "item.completed" -> (event["item"] as? JsonObject)?.let { onItem(it, completed = true) }
                "turn.completed" -> {
                    turnCompleted = true
                    failure = null
                    (event["usage"] as? JsonObject)?.let(::onUsage)
                }
                "turn.failed" -> failure = errorText((event["error"] as? JsonObject)?.string("message") ?: event.string("message"))
                "error" -> failure = errorText(event.string("message"))
            }
        }

        private fun onItem(item: JsonObject, completed: Boolean) {
            val id = item.string("id").orEmpty()
            when (item.string("type")) {
                "agent_message" -> if (completed) {
                    item.string("text")?.let {
                        lastMessage = it
                        handle.emit(AgentEvent.Text(it))
                    }
                }
                "command_execution" -> toolCall(id, completed, "shell", item.string("command").orEmpty())
                "mcp_tool_call" -> toolCall(id, completed, "${item.string("server").orEmpty()}.${item.string("tool").orEmpty()}", "")
                "file_change" -> if (completed) {
                    ((item["changes"] as? JsonArray) ?: JsonArray(emptyList())).forEach { change ->
                        (change as? JsonObject)?.string("path")?.let { path ->
                            val relative = relativeTo(path)
                            if (changed.add(relative)) handle.emit(AgentEvent.FileChange(relative))
                        }
                    }
                }
            }
        }

        /** One ToolCall per item: when it starts, or when it completes if the start was not reported. */
        private fun toolCall(id: String, completed: Boolean, tool: String, detail: String) {
            if (!completed) {
                started += id
                handle.emit(AgentEvent.ToolCall(tool, detail))
            } else if (id !in started) {
                handle.emit(AgentEvent.ToolCall(tool, detail))
            }
        }

        private fun relativeTo(path: String): String {
            val file = File(path)
            if (!file.isAbsolute) return path
            return runCatching { workDir.canonicalFile.toPath().relativize(file.canonicalFile.toPath()).toString() }
                .getOrDefault(path).takeUnless { it.startsWith("..") } ?: path
        }

        /** `input_tokens` in a `turn.completed` block includes the cached ones; the cached ones are not counted as input here. */
        private fun onUsage(usage: JsonObject) {
            val total = usage.long("input_tokens") ?: 0L
            val cached = usage.long("cached_input_tokens") ?: 0L
            input += (total - cached).coerceAtLeast(0L)
            output += usage.long("output_tokens") ?: 0L
            haveUsage = true
            handle.emit(AgentEvent.UsageUpdate(AgentUsage(inputTokens = input, outputTokens = output)))
        }

        @Synchronized
        fun result(exitCode: Int, stderr: String): AgentResult {
            val usage = if (haveUsage) AgentUsage(inputTokens = input, outputTokens = output) else null
            val files = changed.toList().takeIf { it.isNotEmpty() }
            val text = lastMessage
            if (turnCompleted && text != null) {
                return AgentResult(AgentStatus.SUCCEEDED, text = text, usage = usage, changedFiles = files)
            }
            val why = failure
                ?: stderr.trim().takeLast(ERROR_TAIL).ifBlank { null }
                ?: if (turnCompleted) "codex finished without a reply" else "codex exec ended with no result (exit $exitCode)"
            val message = "codex exec failed (exit $exitCode): $why"
            return AgentResult(
                AgentStatus.FAILED, error = message, usage = usage, changedFiles = files,
                engineUnavailable = FATAL.containsMatchIn(why)
            )
        }

        private fun JsonObject.string(key: String): String? = (this[key] as? JsonPrimitive)?.contentOrNull
        private fun JsonObject.long(key: String): Long? = (this[key] as? JsonPrimitive)?.longOrNull
    }

    companion object {
        const val ID = "codex-cli"

        private const val VERSION_TIMEOUT_MS = 10_000
        private const val LOGIN_TIMEOUT_MS = 20_000
        private const val ERROR_TAIL = 500
        private val BARE_KEY = Regex("[A-Za-z0-9_-]+")
        private val UNKNOWN_SUBCOMMAND = Regex("unrecogni[sz]ed|unexpected argument|no such command|unknown (sub)?command", RegexOption.IGNORE_CASE)
        private val FATAL = Regex(
            "401 unauthorized|not logged in|codex login|invalid api key|usage limit|model is not supported|model_not_found",
            RegexOption.IGNORE_CASE
        )

        /** The `--sandbox` value for [profile]. */
        fun sandboxFor(profile: PermissionProfile): String = when (profile) {
            PermissionProfile.READ_ONLY -> "read-only"
            PermissionProfile.EDIT_WORKSPACE -> "workspace-write"
            PermissionProfile.EDIT_AND_RUN -> "danger-full-access"
        }

        private fun firstLine(text: String): String? = text.lineSequence().firstOrNull { it.isNotBlank() }?.trim()

        private fun toml(value: String): String = JsonPrimitive(value).toString()

        private fun tomlKey(key: String): String = if (BARE_KEY.matches(key)) key else toml(key)

        /** The message inside an API error that Codex passes on as a JSON string, else the text's tail. */
        internal fun errorText(message: String?): String {
            if (message.isNullOrBlank()) return ""
            val inner = runCatching {
                ((Json.parseToJsonElement(message) as? JsonObject)?.get("error") as? JsonObject)
            }.getOrNull()
            val text = (inner?.get("message") as? JsonPrimitive)?.contentOrNull
            if (text != null) {
                val code = (inner["code"] as? JsonPrimitive)?.contentOrNull ?: (inner["type"] as? JsonPrimitive)?.contentOrNull ?: "error"
                return "$code: $text"
            }
            return message.takeLast(ERROR_TAIL)
        }
    }
}
