package com.jetbrains.acadus.adapters

import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.diagnostic.thisLogger
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.adapters.ai.ClaudeCliBackend
import com.jetbrains.acadus.adapters.ai.OpenAiHttpBackend
import com.jetbrains.acadus.adapters.ai.RewriteBackend
import com.jetbrains.acadus.adapters.ai.RewriteOutcome
import com.jetbrains.acadus.adapters.ai.SubstitutionBackend
import com.jetbrains.acadus.engine.AnchorProtector
import com.jetbrains.acadus.engine.latex.LaTeXRewriteProtector
import com.jetbrains.acadus.settings.AcadusConfig
import com.jetbrains.acadus.settings.AcadusSettings
import com.jetbrains.acadus.settings.AiBackend
import com.jetbrains.acadus.ui.AcadusNotifications

@Service(Service.Level.PROJECT)
open class AiRewriteService(private val project: Project) {

    companion object {
        private val systemPrompt: String by lazy {
            AiRewriteService::class.java.getResourceAsStream("/prompts/rewrite_system.txt")
                ?.bufferedReader()?.readText()
                ?: "Rewrite the sentence with the new value."
        }
    }

    // Tracks degradation reasons we've already notified about to avoid repeated balloons.
    private val notifiedReasons = mutableSetOf<String>()

    fun proposeRewrite(sentence: String, oldValue: String, newValue: String): String =
        proposeRewrite(sentence, oldValue, newValue, isLaTeX = false, paragraph = null)

    fun proposeRewrite(sentence: String, oldValue: String, newValue: String, isLaTeX: Boolean): String =
        proposeRewrite(sentence, oldValue, newValue, isLaTeX = isLaTeX, paragraph = null)

    open fun proposeRewrite(
        sentence: String, oldValue: String, newValue: String,
        isLaTeX: Boolean, paragraph: String?, valueContext: String? = null
    ): String {
        // Mask LaTeX commands when in a .tex context.
        val latexProtected = if (isLaTeX) LaTeXRewriteProtector.protect(sentence) else null
        if (latexProtected?.isFullyMath == true) return sentence.replaceFirst(oldValue, newValue)

        val textToMask = latexProtected?.masked ?: sentence

        // Mask Acadus anchor comments so the model sees opaque sentinel tokens.
        val anchored = AnchorProtector.protect(textToMask)

        // R3: pass paragraph context when config requests it
        val config = project.service<AcadusConfig>()
        val context = if (paragraph != null && runCatching { config.aiContext() }.getOrDefault("sentence") == "paragraph") {
            paragraph
        } else null

        val backend = resolvedBackend()
        val outcome = backend.propose(anchored.masked, oldValue, newValue, context, valueContext)

        val rewritten = when (outcome) {
            is RewriteOutcome.Proposed -> {
                thisLogger().info("AI rewrite: ${backend.javaClass.simpleName} proposed a change ($oldValue -> $newValue)")
                outcome.sentence
            }
            is RewriteOutcome.Degraded -> {
                thisLogger().info("AI rewrite: ${backend.javaClass.simpleName} degraded to substitution: ${outcome.reason}")
                notifyDegradedOnce(outcome.reason)
                outcome.sentence // substitution fallback already applied inside the backend
            }
        }

        // Restore anchor sentinels.
        val anchorRestored = AnchorProtector.restore(rewritten, anchored.spans)

        // Restore LaTeX sentinels if applicable.
        return if (latexProtected != null) {
            LaTeXRewriteProtector.restore(anchorRestored, latexProtected.spans)
        } else {
            anchorRestored
        }
    }

    fun isAvailable(): Boolean = resolvedBackend().isAvailable()

    /**
     * Resolves the backend to use. Priority:
     *  1. HOCON config provider setting (per-project or user-level file)
     *  2. IDE settings AiBackend enum (for users who haven't created a HOCON file)
     */
    private fun resolvedBackend(): RewriteBackend {
        val config = project.service<AcadusConfig>()

        // Only a provider explicitly set in a .acadus/acadus.conf file overrides the IDE settings
        // enum -- the bundled reference.conf default ("http") must not silently win over whatever
        // backend the user picked in Settings > Tools > Acadus.
        val provider = runCatching { config.aiProviderOverride() }.getOrNull()

        val backend = when (provider) {
            "none" -> AiBackend.NONE
            "http" -> AiBackend.HTTP
            "claude-cli" -> AiBackend.CLAUDE_CLI
            // Fall back to IDE settings enum.
            else -> AcadusSettings.getInstance().state.aiBackend
        }

        return when (backend) {
            AiBackend.HTTP -> resolveHttpBackend(config)
            AiBackend.CLAUDE_CLI -> resolveClaudeCliBackend(config)
            else -> SubstitutionBackend()
        }
    }

    private fun resolveHttpBackend(config: AcadusConfig): RewriteBackend {
        val apiKey = config.resolveApiKey()
        if (apiKey.isNullOrBlank()) {
            // No key → degrade loudly the first time.
            notifyDegradedOnce("no API key configured (set ACADUS_API_KEY, OPENAI_API_KEY, or enter key in Settings > Tools > Acadus)")
            return SubstitutionBackend()
        }

        // Let HOCON win over IDE settings fields; fall back to IDE settings if HOCON has defaults.
        val baseUrl = config.aiBaseUrl().ifBlank { AcadusSettings.getInstance().state.httpEndpointBaseUrl }
        val model = config.aiModel().ifBlank { AcadusSettings.getInstance().state.httpModelName }
        val timeout = runCatching { config.aiRequestTimeoutSeconds() }.getOrDefault(60)
        val temperature = runCatching { config.aiTemperature() }.getOrDefault(0.2)
        val maxTokens = runCatching { config.aiMaxTokens() }.getOrDefault(400)

        if (baseUrl.isBlank() || model.isBlank()) {
            notifyDegradedOnce("base URL or model not configured (check Settings > Tools > Acadus or .acadus/acadus.conf)")
            return SubstitutionBackend()
        }

        return OpenAiHttpBackend(baseUrl, model, apiKey, systemPrompt, timeout, temperature, maxTokens)
    }

    private fun resolveClaudeCliBackend(config: AcadusConfig): RewriteBackend {
        val cliPath = runCatching { config.aiClaudeCliPath() }.getOrDefault("claude")
            .ifBlank { AcadusSettings.getInstance().state.claudeCliExecutablePath }
        val model = runCatching { config.aiClaudeCliModel() }.getOrDefault("")
            .ifBlank { AcadusSettings.getInstance().state.claudeCliModel }
        val timeout = runCatching { config.aiClaudeCliTimeoutSeconds() }.getOrDefault(60)

        if (cliPath.isBlank()) {
            notifyDegradedOnce("claude CLI path not configured (check Settings > Tools > Acadus)")
            return SubstitutionBackend()
        }

        return ClaudeCliBackend(cliPath, model, systemPrompt, timeout)
    }

    private fun notifyDegradedOnce(reason: String) {
        if (notifiedReasons.add(reason)) {
            AcadusNotifications.notifyAiDegraded(project, reason)
        }
    }
}
