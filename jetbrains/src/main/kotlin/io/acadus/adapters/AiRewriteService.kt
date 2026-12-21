package io.acadus.adapters

import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.diagnostic.thisLogger
import com.intellij.openapi.project.Project
import io.acadus.adapters.ai.AgentJobRewriteBackend
import io.acadus.adapters.ai.RewriteBackend
import io.acadus.adapters.ai.RewriteOutcome
import io.acadus.adapters.ai.SubstitutionBackend
import io.acadus.agents.AgentRole
import io.acadus.agents.AgentRoleResolver
import io.acadus.agents.AgentService
import io.acadus.agents.PromptTemplate
import io.acadus.agents.PromptTemplates
import io.acadus.agents.claudecli.ClaudeCliEngine
import io.acadus.engine.AnchorProtector
import io.acadus.engine.latex.LaTeXRewriteProtector
import io.acadus.settings.AcadusConfig
import io.acadus.settings.AcadusSettings
import io.acadus.settings.AiBackend
import io.acadus.ui.AcadusNotifications

@Service(Service.Level.PROJECT)
open class AiRewriteService(private val project: Project) {

    companion object {
        private val SENTINEL_LIST = Regex("""(?:[«⟦][A-Z]\d+[»⟧](?:,\s*)?)+""")
        private val systemPrompt: PromptTemplate by lazy { PromptTemplates.load(PromptTemplates.REWRITE_SYSTEM) }
    }

    // Tracks degradation reasons we've already notified about to avoid repeated balloons.
    private val notifiedReasons = mutableSetOf<String>()

    /** What happened to the last proposal made on this thread; see [lastProposal]. */
    enum class ProposalKind {
        /** A model answered, with or without a wording change. */
        AI_ANSWERED,
        /** A model was asked and the call failed or its reply was refused; the value was substituted. */
        AI_FAILED,
        /** No model is configured: the value was substituted. */
        NO_AI
    }

    private val lastKind = ThreadLocal.withInitial { ProposalKind.NO_AI }

    /**
     * How the last [proposeRewrite] on the calling thread went, so a caller can tell a model that found
     * nothing to change from one that never answered. A subclass that overrides [proposeRewrite] overrides
     * this too.
     */
    open fun lastProposal(): ProposalKind = lastKind.get()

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
        lastKind.set(
            when {
                backend is SubstitutionBackend -> ProposalKind.NO_AI
                outcome is RewriteOutcome.Degraded -> ProposalKind.AI_FAILED
                else -> ProposalKind.AI_ANSWERED
            }
        )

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
        // One warning per kind of failure: the sentinels a reply dropped differ from passage to passage.
        if (notifiedReasons.add(reason.replace(SENTINEL_LIST, "").trim())) {
            AcadusNotifications.notifyAiDegraded(project, reason)
        }
    }
}
