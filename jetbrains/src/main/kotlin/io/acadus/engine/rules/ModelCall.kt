package io.acadus.engine.rules

import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import io.acadus.agents.AgentJob
import io.acadus.agents.AgentKind
import io.acadus.agents.AgentLimits
import io.acadus.agents.AgentOutput
import io.acadus.agents.AgentResult
import io.acadus.agents.AgentRoleResolver
import io.acadus.agents.AgentService
import io.acadus.agents.PromptTemplates
import io.acadus.settings.AcadusConfig
import io.acadus.settings.AcadusSettings
import io.acadus.settings.AiBackend

/** Check text or suggested wording cannot do what was asked; the message is for the person. */
class RulesException(message: String) : Exception(message)

/** Sends one message to a model and returns its answer. */
typealias SendToModel = (prompt: String, indicator: ProgressIndicator?) -> AgentResult

/** How the text rules ask a model. TypeScript: `rules/modelCall.ts`. */
object ModelCall {

    const val AI_OFF = "The AI backend is set to none, so no text is sent to a model. " +
        "Choose a backend in the settings, or edit the text by hand."

    private const val TIMEOUT_MS = 300_000L
    private const val MAX_OUTPUT_TOKENS = 8000

    /** Whether the person lets Acadus send text to a model. */
    fun allowed(project: Project): Boolean = AgentRoleResolver.rewriteBackend(project) != AiBackend.NONE

    /**
     * A function that sends one message of [role] with the system prompt [templateId] and wants JSON for [schema].
     * Throws [RulesException] when the person switched the AI features off.
     */
    fun create(project: Project, role: String, templateId: String, schema: String): SendToModel {
        if (!allowed(project)) throw RulesException(AI_OFF)
        val template = PromptTemplates.load(templateId)
        val agents = project.service<AgentService>()
        val executable = if (agents.resolve(role).engineId == AgentRoleResolver.FALLBACK_ENGINE) {
            project.service<AcadusConfig>().resolveClaudeCliPath(AcadusSettings.getInstance().state.claudeCliExecutablePath)
        } else {
            null
        }
        return { prompt, indicator ->
            agents.run(
                AgentJob(
                    role = role,
                    kind = AgentKind.COMPLETION,
                    prompt = prompt,
                    systemPrompt = template.text,
                    promptTemplate = template.ref,
                    output = AgentOutput.JsonSchema(schema),
                    limits = AgentLimits(timeoutMs = TIMEOUT_MS, maxOutputTokens = MAX_OUTPUT_TOKENS),
                    effort = "medium",
                    executable = executable
                ),
                indicator
            )
        }
    }
}
