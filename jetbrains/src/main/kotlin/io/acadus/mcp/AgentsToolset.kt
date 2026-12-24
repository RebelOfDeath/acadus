package io.acadus.mcp

import com.intellij.mcpserver.McpToolset
import com.intellij.mcpserver.annotations.McpDescription
import com.intellij.mcpserver.annotations.McpTool
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import io.acadus.agents.AgentEngines
import io.acadus.agents.AgentJobRecord
import io.acadus.agents.AgentRole
import io.acadus.agents.AgentRoleResolver
import io.acadus.agents.AgentStatus
import io.acadus.agents.claudecli.ClaudeCliEngine
import io.acadus.agents.openai.OpenAiCompatibleEngine
import io.acadus.settings.AcadusConfig
import io.acadus.settings.AcadusSettings
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File

@Serializable
data class AgentJobSummary(
    val id: String,
    val role: String,
    val kind: String,
    val engine: String,
    val model: String?,
    val status: String,
    val startedAt: String,
    val finishedAt: String,
    val durationMs: Long,
    val permissionProfile: String,
    val costUsd: Double?,
    val inputTokens: Long?,
    val outputTokens: Long?,
    val cacheReadTokens: Long?,
    val cacheCreationTokens: Long?,
    val changedFiles: List<String>?,
    val error: String?
)

@Serializable
data class AgentJobsReport(
    /** Records that match the filters, before the limit. */
    val matching: Int,
    /** Records in `.acadus/agent-jobs/` that could not be read, and so are in no count. */
    val unreadable: Int,
    val jobs: List<AgentJobSummary>
)

@Serializable
data class AgentEngineInfo(
    val id: String,
    /** What the engine can do: completion, agentic, mcp, structured output, streaming, claude code skills. */
    val capabilities: List<String>,
    /** Whether the engine passed its own check, or null when the call did not ask for a check. */
    val available: Boolean?,
    /** What the check found, or null when no check ran. */
    val detail: String?
)

@Serializable
data class AgentRoleInfo(
    val role: String,
    /** The engine the role runs on now, from the `.acadus/acadus.conf` file, the role table or the default. */
    val engine: String,
    /** The model the role asks for, or null for the engine's own default. */
    val model: String?,
    val engineInstalled: Boolean
)

@Serializable
data class AgentEnginesReport(
    val defaultEngine: String,
    val engines: List<AgentEngineInfo>,
    val roles: List<AgentRoleInfo>
)

/** Reads agent job records and engine status. [jobsDir] is `.acadus/agent-jobs` of the project unless a test says otherwise. */
internal class AgentsOps(private val project: Project, private val jobsDir: File? = null) {

    private val json = Json { ignoreUnknownKeys = true }

    private fun dir(): File = jobsDir ?: File(project.baseDirFile(), ".acadus/agent-jobs")

    fun jobs(role: String?, status: String?, limit: Int): AgentJobsReport {
        if (limit !in 1..MAX_LIMIT) toolError("limit takes an integer from 1 to $MAX_LIMIT, not $limit.")
        val wantedStatus = status?.trim()?.ifEmpty { null }?.lowercase()?.replace('-', '_')
        if (wantedStatus != null && wantedStatus !in STATUSES) {
            toolError("Unknown status '$status'. Statuses: ${STATUSES.joinToString()}.")
        }
        val wantedRole = role?.trim()?.ifEmpty { null }

        val files = dir().listFiles { f -> f.isFile && f.extension == "json" }.orEmpty()
        var unreadable = 0
        val records = files.mapNotNull { file ->
            runCatching { json.decodeFromString(AgentJobRecord.serializer(), file.readText()) }
                .onFailure { unreadable++ }
                .getOrNull()
        }
        val matching = records
            .filter { wantedRole == null || it.role == wantedRole }
            .filter { wantedStatus == null || it.status == wantedStatus }
            .sortedWith(compareByDescending<AgentJobRecord> { it.finishedAt }.thenByDescending { it.id })
        return AgentJobsReport(matching.size, unreadable, matching.take(limit).map(::summary))
    }

    private fun summary(r: AgentJobRecord) = AgentJobSummary(
        id = r.id, role = r.role, kind = r.kind, engine = r.engine, model = r.model, status = r.status,
        startedAt = r.startedAt, finishedAt = r.finishedAt, durationMs = r.durationMs,
        permissionProfile = r.permissionProfile, costUsd = r.costUsd, inputTokens = r.inputTokens,
        outputTokens = r.outputTokens, cacheReadTokens = r.cacheReadTokens,
        cacheCreationTokens = r.cacheCreationTokens, changedFiles = r.changedFiles, error = r.error
    )

    fun engines(check: Boolean, only: String?): AgentEnginesReport {
        val installed = AgentEngines.all()
        val chosen = only?.trim()?.ifEmpty { null }?.let { id ->
            installed.filter { it.id == id }.ifEmpty { toolError("No agent engine called '$id'. Installed engines: ${installed.joinToString { it.id }}.") }
        } ?: installed
        val config = project.service<AcadusConfig>()
        val settings = AcadusSettings.getInstance().state

        val infos = chosen.map { engine ->
            val status = if (check) {
                when (engine.id) {
                    ClaudeCliEngine.ID -> engine.check(config.resolveClaudeCliPath(settings.claudeCliExecutablePath))
                    OpenAiCompatibleEngine.ID -> (engine as OpenAiCompatibleEngine).check(project)
                    else -> engine.check()
                }
            } else null
            AgentEngineInfo(
                id = engine.id,
                capabilities = engine.capabilities.map { it.name.lowercase().replace('_', ' ') },
                available = status?.available,
                detail = status?.detail
            )
        }
        val ids = installed.map { it.id }.toSet()
        val roles = AgentRole.ALL.map { role ->
            val resolved = AgentRoleResolver.resolve(project, role)
            AgentRoleInfo(role, resolved.engineId, resolved.model, resolved.engineId in ids)
        }
        return AgentEnginesReport(AgentRoleResolver.defaultEngine(project), infos, roles)
    }

    companion object {
        const val MAX_LIMIT = 200
        val STATUSES: Set<String> = AgentStatus.entries.map { it.name.lowercase() }.toSet()
    }
}

class AcadusAgentsToolset : McpToolset {

    @McpTool(name = "acadus_agent_jobs")
    @McpDescription(
        "Lists the recent agent jobs of this project, newest first, from the records in " +
        ".acadus/agent-jobs/. Every call Acadus makes to a model or an agent is a job (a prose rewrite or a template migration). Each entry has the role, engine, model, status " +
        "(succeeded, failed, timed_out, cancelled or invalid_output), start and end times, duration, " +
        "permission profile, token use and cost when the engine reported them, the files it changed when " +
        "known, and the error text of a job that did not succeed. A record holds no prompt, no reply and " +
        "no key. Read-only."
    )
    suspend fun agentJobs(
        @McpDescription("Only jobs of this role, for example rewrite or template-migration.") role: String? = null,
        @McpDescription("Only jobs with this status: succeeded, failed, timed_out, cancelled or invalid_output.") status: String? = null,
        @McpDescription("Most jobs to return, 1 to 200 (default 20).") limit: Int = 20
    ): AgentJobsReport = acadusCall { AgentsOps(it).jobs(role, status, limit) }

    @McpTool(name = "acadus_agent_engines")
    @McpDescription(
        "Lists the agent engines that are installed (claude-cli, codex-cli, openai-compatible) with what " +
        "each can do, the default engine, and the engine and model each role runs on now. With check set, " +
        "each engine also runs its own test and reports whether it is usable: a version and login check for " +
        "the CLIs, a request to the endpoint for openai-compatible. The claude-cli check makes a real " +
        "headless call, which takes a few seconds and uses a little of the Claude Code subscription. " +
        "Nothing here changes a setting or switches an engine; change them with acadus_update_setting."
    )
    suspend fun agentEngines(
        @McpDescription("Also run each engine's own check.") check: Boolean = false,
        @McpDescription("Limit the list, and the check, to this engine id.") engine: String? = null
    ): AgentEnginesReport =
        if (check) acadusTask("Acadus: checking agent engines") { project, _ -> AgentsOps(project).engines(true, engine) }
        else acadusCall { AgentsOps(it).engines(false, engine) }
}
