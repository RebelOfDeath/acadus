package com.jetbrains.acadus.adapters.ai

import com.intellij.execution.process.CapturingProcessHandler
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.diagnostic.thisLogger
import com.jetbrains.acadus.adapters.ClaudeCli

/**
 * Rewrite backend that shells out to the `claude` CLI in headless print mode, so rewrites can
 * run against a Claude Code subscription/session instead of a separate API key + HTTP endpoint.
 */
class ClaudeCliBackend(
    private val cliPath: String,
    private val model: String,
    private val systemPrompt: String,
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
            // --tools "" disables all tool use: this is a pure text-rewrite task, not a coding session.
            val cmd = ClaudeCli.buildCommand(
                cliPath, userMessage,
                systemPrompt = systemPrompt,
                model = model.ifBlank { null },
                tools = ""
            )
            val output = CapturingProcessHandler(cmd).runProcess(timeoutSeconds * 1000)

            if (output.isTimeout) {
                return RewriteReplyValidator.degrade(maskedSentence, oldValue, newValue, "claude CLI timed out")
            }
            if (output.exitCode != 0) {
                val detail = output.stderr.ifBlank { output.stdout }
                return RewriteReplyValidator.degrade(maskedSentence, oldValue, newValue, "claude CLI exited ${output.exitCode}: $detail")
            }

            val envelope = ClaudeCli.parse(output)
                ?: return RewriteReplyValidator.degrade(maskedSentence, oldValue, newValue, "could not parse claude CLI output")
            if (envelope.isError) {
                return RewriteReplyValidator.degrade(maskedSentence, oldValue, newValue, envelope.result.ifBlank { "claude CLI reported an error" })
            }

            RewriteReplyValidator.validate(envelope.result, maskedSentence, oldValue, newValue)
        } catch (e: Exception) {
            thisLogger().warn("Claude CLI backend request failed", e)
            RewriteReplyValidator.degrade(maskedSentence, oldValue, newValue, e.message ?: "request failed")
        }
    }
}
