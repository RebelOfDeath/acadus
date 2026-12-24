package io.acadus.settings

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.PersistentStateComponent
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.State
import com.intellij.openapi.components.Storage

/** Kept for serialization compatibility; JETBRAINS_AI is hidden from the settings UI. */
enum class AiBackend { NONE, JETBRAINS_AI, HTTP, CLAUDE_CLI }
/** When a model looks for claims in the text that a rule can keep true. */
enum class RulesFindClaims { ON_REQUEST, AUTOMATIC }

/** What happens after a run when new values break a claim that a text rule states. */
enum class RulesOnBroken { FLAG, SUGGEST }

enum class LaTeXEngine { LATEXMK, PDFLATEX, XELATEX, LUALATEX }

/**
 * One row of the agent role table: which engine and model a role (see
 * [io.acadus.agents.AgentRole]) uses. A blank field means "not chosen": the engine falls
 * back to the default engine, the model to the engine's own default.
 */
class AgentRoleEntry {
    var role: String = ""
    var engine: String = ""
    var model: String = ""
}

@State(name = "AcadusSettings", storages = [Storage("acadus.xml")])
@Service(Service.Level.APP)
class AcadusSettings : PersistentStateComponent<AcadusSettings.State> {

    data class State(
        var manuscriptRoot: String = "paper/",
        var executionTimeoutSeconds: Int = 300,
        // Default to CLAUDE_CLI: Acadus is internal-tool-only, and every dev machine already has
        // the claude CLI, so a fresh install can rewrite prose out of the box with no API key.
        var aiBackend: AiBackend = AiBackend.CLAUDE_CLI,
        var httpEndpointBaseUrl: String = "",
        var httpModelName: String = "",
        var claudeCliExecutablePath: String = "claude",
        var claudeCliModel: String = "claude-sonnet-5",
        // The program the codex-cli agent engine runs; a bare name is looked up on PATH.
        var codexExecutablePath: String = "codex",
        var latexEngine: LaTeXEngine = LaTeXEngine.LATEXMK,
        var compileAfterPropagate: Boolean = false,
        var latexRootDocument: String = "",
        var generatedValuesPath: String = "acadus-values.tex",
        // Q3: auto-regenerate on save; only for fast producers (< autoRegenMaxSeconds).
        var autoRegenOnSave: Boolean = false,
        var autoRegenMaxSeconds: Int = 30,
        // Text rules: whether a saved .tex file is read by a model without a request (Check Text).
        var rulesFindClaims: RulesFindClaims = RulesFindClaims.ON_REQUEST,
        // Text rules: whether a broken claim is only shown, or a model also suggests new wording.
        var rulesOnBroken: RulesOnBroken = RulesOnBroken.FLAG,
        // Whether every regeneration has a model reread each paragraph that uses a changed value.
        var rewriteOnRegenerate: Boolean = false,
        // Written by versions that showed a setup wizard; kept so their settings file still loads.
        var setupWizardShown: Boolean = false,
        // acadus-kb (literature knowledge base): a bare name is looked up on PATH and in ~/.local/bin.
        var acadusKbExecutablePath: String = "acadus-kb",
        // Cap on what one sync or add started from the IDE may spend on model calls, in USD.
        var knowledgeBaseBudgetUsd: Double = 5.0,
        // acadus-kb org servers the user signed in to. Addresses and account names only: the
        // access tokens are in PasswordSafe (KbServerCredentials).
        var knowledgeBaseServers: MutableList<KbServerEntry> = mutableListOf(),
        // Agent jobs: the engine a role uses when its row names none, and the role rows. Nothing
        // switches engine on its own; see io.acadus.agents.AgentRoleResolver.
        var agentDefaultEngine: String = "claude-cli",
        var agentRoles: MutableList<AgentRoleEntry> = mutableListOf(),
        // Implement jobs (see io.acadus.implementation): limits and the MCP servers the agent may use.
        var implementTimeoutMinutes: Int = 60,
        var implementMaxCostUsd: Double = 10.0,
        var implementMcpIde: Boolean = true,
        var implementMcpKb: Boolean = true,
        var implementMcpExp: Boolean = true
    )

    private var myState = State()

    override fun getState(): State = myState
    override fun loadState(state: State) { myState = state }

    companion object {
        fun getInstance(): AcadusSettings =
            ApplicationManager.getApplication().getService(AcadusSettings::class.java)
    }
}
