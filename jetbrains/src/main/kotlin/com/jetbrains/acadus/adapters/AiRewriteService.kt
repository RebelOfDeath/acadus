package com.jetbrains.acadus.adapters

import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.diagnostic.thisLogger
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.adapters.ai.AgentJobRewriteBackend
import com.jetbrains.acadus.adapters.ai.RewriteBackend
import com.jetbrains.acadus.adapters.ai.RewriteOutcome
import com.jetbrains.acadus.adapters.ai.SubstitutionBackend
import com.jetbrains.acadus.agents.AgentRole
import com.jetbrains.acadus.agents.AgentRoleResolver
import com.jetbrains.acadus.agents.AgentService
import com.jetbrains.acadus.agents.PromptTemplate
import com.jetbrains.acadus.agents.PromptTemplates
import com.jetbrains.acadus.agents.claudecli.ClaudeCliEngine
import com.jetbrains.acadus.engine.AnchorProtector
import com.jetbrains.acadus.engine.latex.LaTeXRewriteProtector
import com.jetbrains.acadus.settings.AcadusConfig
import com.jetbrains.acadus.settings.AcadusSettings
import com.jetbrains.acadus.settings.AiBackend
import com.jetbrains.acadus.ui.AcadusNotifications

@Service(Service.Level.PROJECT)
open class AiRewriteService(private val project: Project) {

    companion object {
        private val systemPrompt: PromptTemplate by lazy { PromptTemplates.load(PromptTemplates.REWRITE_SYSTEM) }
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
     * Both the Claude CLI and the HTTP backend rewrite through `rewrite` jobs, and the engine and model
     * come from the role table. The Claude CLI path is checked here because it is a plain setting;
     * every other problem comes back from the engine when the job runs.
     */
    private fun resolvedBackend(): RewriteBackend {
        val config = project.service<AcadusConfig>()

        // A provider set in a .acadus/acadus.conf file overrides the IDE settings enum -- the bundled
        // reference.conf default ("http") must not silently win over whatever backend the user
        // picked in Settings > Tools > Acadus. See AgentRoleResolver.rewriteBackend.
        val backend = AgentRoleResolver.rewriteBackend(project)
        if (backend != AiBackend.HTTP && backend != AiBackend.CLAUDE_CLI) return SubstitutionBackend()

        return when (AgentRoleResolver.resolve(project, AgentRole.REWRITE).engineId) {
            ClaudeCliEngine.ID -> resolveClaudeCliBackend(config)
            // The HTTP engine and any other engine report their own problems (a missing key or endpoint)
            // when the job runs, and the rewrite degrades to substitution with that message.
            else -> AgentJobRewriteBackend(project.service<AgentService>(), systemPrompt, requestTimeout(config), maxOutputTokens = maxTokens(config))
        }
    }

    private fun requestTimeout(config: AcadusConfig): Int = runCatching { config.aiRequestTimeoutSeconds() }.getOrDefault(60)

    private fun maxTokens(config: AcadusConfig): Int = runCatching { config.aiMaxTokens() }.getOrDefault(400)

    private fun resolveClaudeCliBackend(config: AcadusConfig): RewriteBackend {
        val settings = AcadusSettings.getInstance().state
        val cliPath = config.resolveClaudeCliPath(settings.claudeCliExecutablePath)
        val timeout = runCatching { config.aiClaudeCliTimeoutSeconds() }.getOrDefault(60)

        if (cliPath.isBlank()) {
            notifyDegradedOnce("claude CLI path not configured (check Settings > Tools > Acadus)")
            return SubstitutionBackend()
        }

        // The model comes from the `rewrite` role: its row in Settings, else the Claude CLI model set here.
        return AgentJobRewriteBackend(project.service<AgentService>(), systemPrompt, timeout, executable = cliPath)
    }

    private fun notifyDegradedOnce(reason: String) {
        if (notifiedReasons.add(reason)) {
            AcadusNotifications.notifyAiDegraded(project, reason)
        }
    }
}
