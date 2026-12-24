package io.acadus.agents

import com.intellij.openapi.extensions.ExtensionPointName
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import kotlinx.serialization.json.JsonElement

/** An engine's answer to [AgentEngine.check]. */
data class EngineStatus(
    val available: Boolean,
    val version: String? = null,
    /** Why the engine is not usable. Null when [available]. */
    val reason: String? = null,
    /** One line for a person: the version and what was verified, or [reason]. */
    val detail: String = reason ?: version.orEmpty()
)

enum class AgentStatus { SUCCEEDED, FAILED, TIMED_OUT, CANCELLED, INVALID_OUTPUT }

data class AgentUsage(
    /** Input that was neither read from a prompt cache nor written to one. */
    val inputTokens: Long? = null,
    val outputTokens: Long? = null,
    /** Input read from the prompt cache, and input written to it. */
    val cacheReadTokens: Long? = null,
    val cacheCreationTokens: Long? = null,
    val costUsd: Double? = null,
    val turns: Int? = null
)

data class AgentResult(
    val status: AgentStatus,
    val text: String = "",
    /** The reply as JSON, when the job gave a schema and the reply satisfied it. */
    val parsed: JsonElement? = null,
    val usage: AgentUsage? = null,
    /** Paths relative to the workspace, or null when the engine cannot tell. */
    val changedFiles: List<String>? = null,
    val error: String? = null,
    /** Where the engine kept a transcript (a file or a session id), if it kept one. */
    val transcript: String? = null,
    /** The engine could not be started at all, as opposed to a job that ran and failed. */
    val engineUnavailable: Boolean = false
) {
    val succeeded: Boolean get() = status == AgentStatus.SUCCEEDED
}

/** What happens while a job runs. Engines emit what they can see. */
sealed interface AgentEvent {
    data class Text(val text: String) : AgentEvent
    data class ToolCall(val tool: String, val detail: String = "") : AgentEvent
    data class FileChange(val path: String) : AgentEvent
    data class UsageUpdate(val usage: AgentUsage) : AgentEvent
}

fun interface AgentEventListener {
    fun onEvent(event: AgentEvent)
}

/** A running job. */
interface AgentHandle {
    val jobId: String

    /** Calls [listener] for every event, including those that came before this call, then for new ones. */
    fun addListener(listener: AgentEventListener)

    /** Asks the engine to stop. Safe to call more than once and after the job ended. */
    fun cancel()

    /**
     * Blocks until the job ends. When [indicator] is cancelled the job is cancelled and the result
     * is [AgentStatus.CANCELLED]. When [timeoutMs] passes the job is cancelled and the result is
     * [AgentStatus.TIMED_OUT]. Null for either means no limit of that kind.
     */
    fun await(indicator: ProgressIndicator?, timeoutMs: Long?): AgentResult
}

/**
 * Runs [AgentJob]s. Register an implementation under the `io.acadus.agentEngine`
 * extension point. Callers never use an engine directly: they submit jobs to [AgentService].
 */
interface AgentEngine {
    /** The id settings use, such as `claude-cli`. */
    val id: String

    val capabilities: Set<AgentCapability>

    /**
     * Whether the engine is usable now, which may mean a real round trip. [executable] overrides
     * the engine's configured program for engines that run one, so Settings can check text that is
     * not saved yet.
     */
    fun check(executable: String? = null): EngineStatus

    /**
     * Starts [job] and returns at once. [resolvedModel] is the model the settings chose for the
     * job's role (the job's own [AgentJob.model] already wins), or null for the engine's default.
     * A failure to start comes back as a handle whose result is [AgentStatus.FAILED], not as an exception.
     */
    fun submit(job: AgentJob, resolvedModel: String?): AgentHandle

    /**
     * Same as [submit], for the project the job belongs to. [AgentService] calls this one. An engine
     * that reads project-level configuration (a `.acadus/acadus.conf` file) overrides it; the others
     * need not.
     */
    fun submit(job: AgentJob, resolvedModel: String?, project: Project?): AgentHandle = submit(job, resolvedModel)

    companion object {
        val EP_NAME: ExtensionPointName<AgentEngine> = ExtensionPointName.create("io.acadus.agentEngine")
    }
}

/** Finds registered engines. */
object AgentEngines {
    fun all(): List<AgentEngine> = AgentEngine.EP_NAME.extensionList

    fun find(id: String): AgentEngine? = all().firstOrNull { it.id == id }

    fun ids(): List<String> = all().map { it.id }

    /** [AgentEngine.check] for the engine called [id], or an unavailable status when none has that id. */
    fun check(id: String, executable: String? = null): EngineStatus =
        find(id)?.check(executable)
            ?: EngineStatus(
                available = false,
                reason = io.acadus.AcadusBundle.message("agent.error.unknownEngine", id, ids().joinToString(", "))
            )
}
