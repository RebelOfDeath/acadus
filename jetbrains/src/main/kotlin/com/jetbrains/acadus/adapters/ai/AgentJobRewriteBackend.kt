package com.jetbrains.acadus.adapters.ai

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.diagnostic.thisLogger
import com.jetbrains.acadus.agents.AgentJob
import com.jetbrains.acadus.agents.AgentKind
import com.jetbrains.acadus.agents.AgentLimits
import com.jetbrains.acadus.agents.AgentRole
import com.jetbrains.acadus.agents.AgentService
import com.jetbrains.acadus.agents.AgentStatus
import com.jetbrains.acadus.agents.PromptTemplate

/**
 * Rewrite backend that submits each rewrite as a `rewrite` completion job to the [AgentService], so
 * rewrites run on whichever engine and model the `rewrite` role names: the Claude Code CLI, the
 * OpenAI-compatible HTTP engine, or any other engine that does completions.
 *
 * [executable] is the program path for a CLI engine when the AI settings hold one more specific than
 * the engine's own setting. [maxOutputTokens] caps the reply for engines that call a model API.
 */
class AgentJobRewriteBackend(
    private val agents: AgentService,
    private val systemPrompt: PromptTemplate,
    private val timeoutSeconds: Int = 60,
    private val executable: String? = null,
    private val maxOutputTokens: Int? = null
) : RewriteBackend {

    override fun isAvailable(): Boolean = true

    override fun propose(
        maskedSentence: String, oldValue: String, newValue: String,
        context: String?, valueContext: String?
    ): RewriteOutcome {
        ApplicationManager.getApplication().assertIsNonDispatchThread()

        val userMessage = buildString {
            if (!valueContext.isNullOrBlank()) {
                appendLine("Other tracked values referenced in this text:")
                appendLine(valueContext)
                appendLine()
            }
            // R3: include paragraph context read-only when provided
            if (!context.isNullOrBlank()) {
                appendLine("Surrounding paragraph (read-only context): $context")
                appendLine()
            }
            appendLine("Original sentence: $maskedSentence")
            appendLine("Old value: $oldValue")
            appendLine("New value: $newValue")
            append("Rewrite the sentence.")
        }

        return try {
            // A completion job runs with no tools: this is a pure text-rewrite task, not a coding session.
            val result = agents.run(
                AgentJob(
                    role = AgentRole.REWRITE,
                    kind = AgentKind.COMPLETION,
                    prompt = userMessage,
                    systemPrompt = systemPrompt.text,
                    promptTemplate = systemPrompt.ref,
                    limits = AgentLimits(timeoutMs = timeoutSeconds * 1000L, maxOutputTokens = maxOutputTokens),
                    executable = executable
                )
            )
            when (result.status) {
                AgentStatus.SUCCEEDED -> RewriteReplyValidator.validate(result.text, maskedSentence, oldValue, newValue)
                AgentStatus.TIMED_OUT -> RewriteReplyValidator.degrade(
                    maskedSentence, oldValue, newValue, result.error?.ifBlank { null } ?: "the rewrite timed out"
                )
                else -> RewriteReplyValidator.degrade(
                    maskedSentence, oldValue, newValue, result.error?.ifBlank { null } ?: "the rewrite request failed"
                )
            }
        } catch (e: Exception) {
            thisLogger().warn("Rewrite job failed", e)
            RewriteReplyValidator.degrade(maskedSentence, oldValue, newValue, e.message ?: "request failed")
        }
    }
}
