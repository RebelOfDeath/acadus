package io.acadus.agents

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import java.io.File
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.util.UUID

/** The features that submit jobs. A role picks the engine and the model from settings. */
object AgentRole {
    const val REWRITE = "rewrite"
    const val TEMPLATE_MIGRATION = "template-migration"
    const val PLAN = "plan"
    const val IMPLEMENT = "implement"
    const val TEXT_CHECK = "text-check"
    const val HEALTH_CHECK = "health-check"

    val ALL: List<String> = listOf(REWRITE, TEMPLATE_MIGRATION, PLAN, IMPLEMENT, TEXT_CHECK, HEALTH_CHECK)
}

/** What an engine can do. A job's [AgentJob.needs] and its kind are checked against these. */
enum class AgentCapability {
    COMPLETION,
    AGENTIC,
    MCP,
    /** The engine itself constrains its reply to a JSON Schema. The layer validates the reply whatever this says. */
    STRUCTURED_OUTPUT,
    STREAMING,
    /** Slash commands that Claude Code resolves from `.claude/skills/`, such as `/my-skill`. */
    CLAUDE_CODE_SKILLS
}

enum class AgentKind {
    /** One answer, no tools. */
    COMPLETION,
    /** A tool loop in a workspace. */
    AGENTIC
}

/** How much a job may change. Each engine maps a profile to its own flags. */
enum class PermissionProfile {
    /** Reads only. Whatever the engine does by default when nothing can ask for approval. */
    READ_ONLY,
    /** May edit files in the workspace. */
    EDIT_WORKSPACE,
    /** May edit files and run commands. */
    EDIT_AND_RUN
}

/** A [profile] with optional explicit tool names on top, in the engine's own naming (for Claude Code, `Read`, `Bash(git *)`). */
data class AgentPermissions(
    val profile: PermissionProfile = PermissionProfile.READ_ONLY,
    val allowedTools: List<String> = emptyList(),
    val deniedTools: List<String> = emptyList()
)

/** An MCP server a job may use. */
sealed interface McpServerConfig {
    val name: String

    data class Stdio(
        override val name: String,
        val command: String,
        val args: List<String> = emptyList(),
        val env: Map<String, String> = emptyMap()
    ) : McpServerConfig

    data class Http(override val name: String, val url: String) : McpServerConfig
}

/** What the reply must look like. */
sealed interface AgentOutput {
    data object Text : AgentOutput

    /** The reply must contain one JSON value that satisfies [schema], as far as [JsonSchemaSubset] checks it. */
    data class JsonSchema(val schema: String) : AgentOutput {
        constructor(schema: JsonObject) : this(schema.toString())

        /** The parsed schema, or null when [schema] is not JSON. */
        fun parsed(): JsonElement? = runCatching { Json.parseToJsonElement(schema) }.getOrNull()
    }
}

/** Every field is optional. A null field means the engine's own default. */
data class AgentLimits(
    val timeoutMs: Long? = null,
    val maxTurns: Int? = null,
    val maxCostUsd: Double? = null,
    /** Cap on the reply's length in tokens, for engines that call a model API directly. */
    val maxOutputTokens: Int? = null
)

/** The versioned prompt template a job's prompts came from, for the job record. */
data class PromptRef(val id: String, val version: Int)

/**
 * What a caller submits. The layer does not change [prompt] or [systemPrompt], so every engine
 * receives the same instructions.
 */
data class AgentJob(
    val role: String,
    val kind: AgentKind,
    val prompt: String,
    val systemPrompt: String? = null,
    /** The directory an agentic job works in (the project, a shadow copy, a worktree), or none. */
    val workspace: File? = null,
    val permissions: AgentPermissions = AgentPermissions(),
    val mcp: List<McpServerConfig> = emptyList(),
    val output: AgentOutput = AgentOutput.Text,
    val limits: AgentLimits = AgentLimits(),
    val needs: Set<AgentCapability> = emptySet(),
    /** Overrides the model the role's settings name. Blank means no override. */
    val model: String? = null,
    /** How much the model thinks (`low`, `medium`, `high`), for engines that take it. Null means the engine's own default. */
    val effort: String? = null,
    /** The prompt template that [prompt] or [systemPrompt] came from, if any. */
    val promptTemplate: PromptRef? = null,
    /** Path of the program a CLI engine runs, when the caller has one more specific than the engine's setting. */
    val executable: String? = null,
    val id: String = newJobId(role)
) {
    companion object {
        private val stamp = DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss")

        /** A file-name-safe id: the role, the local time, and six random characters. */
        fun newJobId(role: String): String =
            "$role-${LocalDateTime.now().format(stamp)}-${UUID.randomUUID().toString().take(6)}"
    }
}
