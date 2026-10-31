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
 * rewrites run on whichever engine and model the `rewrite` role names (Claude Code CLI by default,
 * on a Claude Code subscription/session instead of a separate API key + HTTP endpoint).
 */
class ClaudeCliBackend(
    private val agents: AgentService,
    private val cliPath: String,
    private val systemPrompt: PromptTemplate,
    private val timeoutSeconds: Int = 60
) : RewriteBackend {

    override fun isAvailable(): Boolean = cliPath.isNotBlank()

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
                    limits = AgentLimits(timeoutMs = timeoutSeconds * 1000L),
                    executable = cliPath
                )
            )
            when (result.status) {
                AgentStatus.SUCCEEDED -> RewriteReplyValidator.validate(result.text, maskedSentence, oldValue, newValue)
                AgentStatus.TIMED_OUT -> RewriteReplyValidator.degrade(maskedSentence, oldValue, newValue, "claude CLI timed out")
                else -> RewriteReplyValidator.degrade(
                    maskedSentence, oldValue, newValue, result.error?.ifBlank { null } ?: "claude CLI request failed"
                )
            }
        } catch (e: Exception) {
            thisLogger().warn("Claude CLI backend request failed", e)
            RewriteReplyValidator.degrade(maskedSentence, oldValue, newValue, e.message ?: "request failed")
        }
    }
}
