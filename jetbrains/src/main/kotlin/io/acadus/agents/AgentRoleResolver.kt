package io.acadus.agents

import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import io.acadus.settings.AcadusConfig
import io.acadus.settings.AcadusSettings
import io.acadus.settings.AgentRoleEntry
import io.acadus.settings.AiBackend

/** The engine and model a role runs with. A null [model] means the engine's own default. */
data class ResolvedRole(val role: String, val engineId: String, val model: String?)

/**
 * Turns a role into an engine and a model. Nothing here switches engine because one is missing:
 * the result is only what the person configured, and a job that cannot run says so.
 *
 * Engine, first match wins:
 * 1. `acadus.agents.roles.<role>.engine` in a `.acadus/acadus.conf` file
 * 2. the role's row in Settings > Tools > Acadus
 * 3. for `rewrite` and `text-check`, the AI rewrite backend chosen before roles existed (Claude Code CLI maps to
 *    `claude-cli`, HTTP endpoint to `openai-compatible`)
 * 4. `acadus.agents.default-engine` in a `.acadus/acadus.conf` file
 * 5. the default engine in Settings
 *
 * Model, first match wins: the same file key (`...model`), the role's row, and for `rewrite` and `text-check`
 * on `claude-cli` the Claude CLI model that the AI rewrite settings already hold.
 */
object AgentRoleResolver {

    const val FALLBACK_ENGINE = "claude-cli"

    /** The engine id of the OpenAI-compatible HTTP engine. */
    const val OPENAI_COMPATIBLE = "openai-compatible"

    fun resolve(project: Project, role: String): ResolvedRole {
        val config = project.service<AcadusConfig>()
        val settings = AcadusSettings.getInstance().state
        val row = row(role)

        val engine = config.agentRoleOverride(role, "engine")
            ?: row?.engine?.trim()?.ifBlank { null }
            ?: legacyEngine(project, role)
            ?: defaultEngine(project)

        val model = config.agentRoleOverride(role, "model")
            ?: row?.model?.trim()?.ifBlank { null }
            ?: if (followsRewrite(role) && engine == "claude-cli") {
                config.resolveClaudeCliModel(settings.claudeCliModel).ifBlank { null }
            } else null

        return ResolvedRole(role, engine, model)
    }

    fun defaultEngine(project: Project): String =
        project.service<AcadusConfig>().agentDefaultEngineOverride()
            ?: AcadusSettings.getInstance().state.agentDefaultEngine.trim().ifBlank { FALLBACK_ENGINE }

    /**
     * The AI rewrite backend in force: a provider set in a `.acadus/acadus.conf` file wins over the
     * Settings choice, because it always has.
     */
    fun rewriteBackend(project: Project): AiBackend {
        val provider = runCatching { project.service<AcadusConfig>().aiProviderOverride() }.getOrNull()
        return when (provider) {
            "none" -> AiBackend.NONE
            "http" -> AiBackend.HTTP
            "claude-cli" -> AiBackend.CLAUDE_CLI
            else -> AcadusSettings.getInstance().state.aiBackend
        }
    }

    private fun followsRewrite(role: String) = role == AgentRole.REWRITE || role == AgentRole.TEXT_CHECK

    private fun legacyEngine(project: Project, role: String): String? {
        if (!followsRewrite(role)) return null
        return when (rewriteBackend(project)) {
            AiBackend.CLAUDE_CLI -> "claude-cli"
            AiBackend.HTTP -> OPENAI_COMPATIBLE
            else -> null
        }
    }

    private fun row(role: String): AgentRoleEntry? =
        AcadusSettings.getInstance().state.agentRoles.firstOrNull { it.role == role }

    /** Writes the rows of the role table, dropping rows with nothing chosen. */
    fun saveRows(rows: Map<String, Pair<String, String>>) {
        val state = AcadusSettings.getInstance().state
        state.agentRoles = rows.entries
            .filter { (_, value) -> value.first.isNotBlank() || value.second.isNotBlank() }
            .map { (role, value) ->
                AgentRoleEntry().apply {
                    this.role = role
                    engine = value.first.trim()
                    model = value.second.trim()
                }
            }
            .toMutableList()
    }

    /** The role table as (engine, model) per known role, blank where nothing is chosen. */
    fun rows(): Map<String, Pair<String, String>> {
        val saved = AcadusSettings.getInstance().state.agentRoles.associateBy { it.role }
        return AgentRole.ALL.associateWith { role -> (saved[role]?.engine ?: "") to (saved[role]?.model ?: "") }
    }
}
