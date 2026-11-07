package com.jetbrains.acadus.mcp

import com.intellij.mcpserver.McpToolset
import com.intellij.mcpserver.annotations.McpDescription
import com.intellij.mcpserver.annotations.McpTool
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.adapters.AiRewriteService
import com.jetbrains.acadus.adapters.ArsAdapter
import com.jetbrains.acadus.adapters.OverleafSyncAdapter
import com.jetbrains.acadus.adapters.ZoteroAdapter
import com.jetbrains.acadus.agents.AgentEngines
import com.jetbrains.acadus.agents.AgentRole
import com.jetbrains.acadus.agents.AgentRoleResolver
import com.jetbrains.acadus.agents.claudecli.ClaudeCliEngine
import com.jetbrains.acadus.engine.latex.LaTeXToolchainCheck
import com.jetbrains.acadus.settings.AcadusConfig
import com.jetbrains.acadus.settings.AcadusProjectSettings
import com.jetbrains.acadus.settings.AcadusSettings
import com.jetbrains.acadus.settings.AiBackend
import com.jetbrains.acadus.settings.ArsMode
import com.jetbrains.acadus.settings.LaTeXEngine
import com.jetbrains.acadus.settings.LatexPdfSync
import com.jetbrains.acadus.settings.OverleafCredentials
import kotlinx.serialization.Serializable

@Serializable
data class SettingInfo(
    val key: String,
    val scope: String,
    val type: String,
    val value: String,
    val allowedValues: List<String>? = null,
    val writable: Boolean,
    val description: String
)

@Serializable
data class EffectiveAiConfig(
    val providerOverrideFromConf: String?,
    val httpBaseUrl: String,
    val httpModel: String,
    val claudeCliPath: String,
    val claudeCliModel: String,
    val rewriteContext: String,
    val rewriteBackendAvailable: Boolean
)

@Serializable
data class SecretPresence(val aiApiKey: Boolean, val overleafToken: Boolean, val overleafAccountToken: Boolean)

@Serializable
data class SettingsReport(
    val settings: List<SettingInfo>,
    val effectiveAi: EffectiveAiConfig,
    val secretsConfigured: SecretPresence,
    val confFiles: List<String>
)

@Serializable
data class CheckResult(val ok: Boolean, val detail: String)

@Serializable
data class EnvironmentReport(
    val latexEngine: String,
    val latex: CheckResult,
    val latexInstallUrl: String?,
    val biber: CheckResult,
    val bibtex: CheckResult,
    val aiBackend: String,
    val rewriteBackendAvailable: Boolean,
    val claudeCli: CheckResult?,
    val citationCheckConfigured: Boolean,
    val overleafConnected: Boolean,
    val zotero: CheckResult?
)

/**
 * One table of every user-facing setting from Settings > Tools > Acadus (IDE-wide) and the
 * project's own `.idea/acadus.xml`, so get and update can't drift apart. Seed-only copies,
 * dead flags and UI bookkeeping are left out on purpose.
 */
internal class SettingsOps(private val project: Project) {

    class Setting(
        val key: String,
        val scope: String,
        val type: String,
        val description: String,
        val allowed: List<String>? = null,
        /** Changing it decides which program Acadus later runs, so the user confirms it. */
        val choosesExecutable: Boolean = false,
        val get: () -> String,
        val set: ((String) -> Unit)? = null
    )

    private val app get() = AcadusSettings.getInstance().state
    private val proj get() = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state

    val settings: List<Setting> = listOf(
        enumSetting("aiBackend", "ide", "Backend that proposes prose rewrites when a bound value changes; a .acadus/acadus.conf provider wins over it.",
            listOf(AiBackend.CLAUDE_CLI, AiBackend.HTTP, AiBackend.NONE), { app.aiBackend }, { app.aiBackend = it }),
        stringSetting("httpEndpointBaseUrl", "ide", "Base URL of an OpenAI-compatible endpoint for the HTTP backend.", { app.httpEndpointBaseUrl }, { app.httpEndpointBaseUrl = it }),
        stringSetting("httpModelName", "ide", "Model name for the HTTP backend.", { app.httpModelName }, { app.httpModelName = it }),
        stringSetting("claudeCliExecutablePath", "ide", "Claude Code CLI that the claude-cli agent engine runs (rewrites, template migration).", { app.claudeCliExecutablePath }, { app.claudeCliExecutablePath = it }, choosesExecutable = true),
        stringSetting("claudeCliModel", "ide", "Model the Claude CLI rewrite backend uses.", { app.claudeCliModel }, { app.claudeCliModel = it }),
        stringSetting("codexExecutablePath", "ide", "Codex CLI that the codex-cli agent engine runs.", { app.codexExecutablePath }, { app.codexExecutablePath = it.ifBlank { "codex" } }, choosesExecutable = true),
        enumSetting("arsMode", "ide", "How citations are checked: through the Claude CLI ARS plugin, a local ARS checkout's scripts, or off.",
            ArsMode.entries, { app.arsMode }, { app.arsMode = it }),
        stringSetting("arsExecutablePath", "ide", "Claude CLI used by the citation check in CLAUDE_CLI mode.", { app.arsExecutablePath }, { app.arsExecutablePath = it }, choosesExecutable = true),
        stringSetting("arsCheckoutPath", "ide", "ARS repository checkout whose scripts LOCAL_SCRIPTS mode runs.", { app.arsCheckoutPath }, { app.arsCheckoutPath = it }, choosesExecutable = true),
        enumSetting("latexEngine", "ide", "LaTeX engine for compiling the manuscript.", LaTeXEngine.entries, { app.latexEngine }, { app.latexEngine = it }),
        intSetting("executionTimeoutSeconds", "ide", "Timeout for producer runs and LaTeX compiles.", 1..3_600, { app.executionTimeoutSeconds }, { app.executionTimeoutSeconds = it }),
        boolSetting("autoRegenOnSave", "ide", "Regenerate stale producers automatically when a file is saved, if their last run was fast.", { app.autoRegenOnSave }, { app.autoRegenOnSave = it }),
        intSetting("autoRegenMaxSeconds", "ide", "Longest last-run duration a producer may have to be regenerated on save.", 1..300, { app.autoRegenMaxSeconds }, { app.autoRegenMaxSeconds = it }),
        stringSetting("agentDefaultEngine", "ide", "Agent engine that every role without its own engine uses (see Settings > Tools > Acadus > Agents).", { app.agentDefaultEngine }, { app.agentDefaultEngine = it.ifBlank { AgentRoleResolver.FALLBACK_ENGINE } }, choosesExecutable = true),
        stringSetting("manuscriptRoot", "project", "Manuscript folder, relative to the project root, ending in '/'.", { proj.manuscriptRoot }, { proj.manuscriptRoot = if (it.isBlank() || it.endsWith("/")) it else "$it/" }),
        stringSetting("latexRootDocument", "project", "Root .tex document to compile and check; when set and present it wins over detection.", { proj.latexRootDocument }, { proj.latexRootDocument = it }),
        stringSetting("generatedValuesPath", "project", "File Acadus writes propagated values into, relative to the project root. acadus.sty only loads acadus-values.tex by itself; any other path must be \\input in the preamble.", { proj.generatedValuesPath }, { proj.generatedValuesPath = it }),
        enumSetting("latexPdfSync", "project", "Recompile policy when propagated values change: never, notify, or compile automatically.",
            LatexPdfSync.entries, { proj.latexPdfSync }, { proj.latexPdfSync = it }),
        Setting("paperTemplate", "project", "string", "Venue template of the manuscript. Change it with acadus_prepare_template_migration.", get = { AcadusProjectSettings.getInstance(project).paperTemplate() }),
        Setting("overleafRemoteUrl", "project", "string", "Overleaf git remote. Set it with acadus_overleaf_connect.", get = { proj.overleafRemoteUrl }),
        Setting("overleafLastSyncedCommit", "project", "string", "Overleaf commit of the last conflict-free sync.", get = { proj.overleafLastSyncedCommit }),
        intSetting("overleafAutoPullMinutes", "project", "Pull from Overleaf every N minutes (0 = off). Takes effect on the next project open.", 0..1_440, { proj.overleafAutoPullMinutes }, { proj.overleafAutoPullMinutes = it }),
        stringSetting("zoteroLocalApiBaseUrl", "project", "Zotero desktop local API (needs 'Allow other applications' in Zotero).", { proj.zoteroLocalApiBaseUrl }, { proj.zoteroLocalApiBaseUrl = it }),
        stringSetting("zoteroAdditionalGroupIds", "project", "Comma-separated Zotero group ids to browse when auto-discovery misses them.", { proj.zoteroAdditionalGroupIds }, { proj.zoteroAdditionalGroupIds = it }),
        stringSetting("zoteroBibPath", "project", ".bib file tracked references are written to, relative to the root document's folder.", { proj.zoteroBibPath }, { proj.zoteroBibPath = it }),
        stringSetting("acadusKbExecutablePath", "ide", "acadus-kb CLI for the literature knowledge base; a bare name is looked up on PATH and in ~/.local/bin.", { app.acadusKbExecutablePath }, { app.acadusKbExecutablePath = it }, choosesExecutable = true),
        Setting("knowledgeBaseBudgetUsd", "ide", "number", "Most a knowledge base sync or add may spend on model calls, in USD. Only the user can change it, in Settings > Tools > Acadus.", get = { app.knowledgeBaseBudgetUsd.toString() }),
        Setting("knowledgeBaseExternalPath", "project", "string", "Absolute path of a knowledge base outside the project, or empty for the in-project folder. Set it with acadus_kb_link.", get = { proj.knowledgeBaseExternalPath }),
        Setting("knowledgeBaseConnection", "project", "string", "How the knowledge base is reached: folder, command, or server. Only the user can change it, in Settings > Tools > Acadus.", get = { proj.knowledgeBaseConnection }),
        Setting("knowledgeBaseServerUrl", "project", "string", "Address of the acadus-kb org server the project signs in to; the access token is in the IDE's password safe and never shown. Only the user can change it, in Settings > Tools > Acadus.", get = { proj.knowledgeBaseServerUrl })
    ) + AgentRole.ALL.flatMap { role ->
        listOf(
            stringSetting("agentEngine.$role", "ide", "Agent engine for the $role role; blank uses the default engine.",
                { AgentRoleResolver.rows()[role]?.first.orEmpty() }, { setAgentRow(role, engine = it) }, choosesExecutable = true),
            stringSetting("agentModel.$role", "ide", "Model for the $role role; blank uses the engine's own default.",
                { AgentRoleResolver.rows()[role]?.second.orEmpty() }, { setAgentRow(role, model = it) })
        )
    }

    private fun setAgentRow(role: String, engine: String? = null, model: String? = null) {
        val rows = AgentRoleResolver.rows().toMutableMap()
        val (oldEngine, oldModel) = rows[role] ?: ("" to "")
        rows[role] = (engine ?: oldEngine) to (model ?: oldModel)
        AgentRoleResolver.saveRows(rows)
    }

    fun setting(key: String): Setting =
        settings.firstOrNull { it.key == key } ?: toolError("Unknown setting '$key'. acadus_get_settings lists them.")

    fun report(): SettingsReport {
        val config = project.service<AcadusConfig>()
        val overleafUrl = proj.overleafRemoteUrl
        return SettingsReport(
            settings = settings.map {
                SettingInfo(it.key, it.scope, it.type, it.get(), it.allowed, it.set != null, it.description)
            },
            effectiveAi = EffectiveAiConfig(
                providerOverrideFromConf = config.aiProviderOverride(),
                httpBaseUrl = config.resolveHttpBaseUrl(app.httpEndpointBaseUrl),
                httpModel = config.resolveHttpModel(app.httpModelName),
                claudeCliPath = config.resolveClaudeCliPath(app.claudeCliExecutablePath),
                claudeCliModel = config.resolveClaudeCliModel(app.claudeCliModel),
                rewriteContext = config.aiContext(),
                rewriteBackendAvailable = project.service<AiRewriteService>().isAvailable()
            ),
            secretsConfigured = SecretPresence(
                aiApiKey = !config.resolveApiKey().isNullOrBlank(),
                overleafToken = overleafUrl.isNotBlank() && !OverleafCredentials.resolveToken(overleafUrl).isNullOrBlank(),
                overleafAccountToken = !OverleafCredentials.resolveDefaultToken().isNullOrBlank()
            ),
            confFiles = listOf(".acadus/acadus.conf (project, committed)", "~/.acadus/acadus.conf (user)")
        )
    }

    fun update(key: String, value: String): SettingInfo {
        val setting = setting(key)
        val set = setting.set ?: toolError("Setting '$key' is read-only here. ${setting.description}")
        set(value.trim())
        if (setting.scope == "ide") project.service<AcadusConfig>().invalidate()
        return SettingInfo(setting.key, setting.scope, setting.type, setting.get(), setting.allowed, true, setting.description)
    }

    fun setSecret(name: String, value: String): String {
        val cleared = value.isBlank()
        when (name) {
            "ai_api_key" -> project.service<AcadusConfig>().storeApiKey(value.ifBlank { null })
            "overleaf_token" -> {
                val url = proj.overleafRemoteUrl.ifBlank { toolError("No Overleaf remote is connected; call acadus_overleaf_connect, which also takes the token.") }
                OverleafCredentials.storeToken(url, value.ifBlank { null })
            }
            "overleaf_account_token" -> OverleafCredentials.storeDefaultToken(value.ifBlank { null })
            else -> toolError("Unknown secret '$name'. Use ai_api_key, overleaf_token or overleaf_account_token.")
        }
        return if (cleared) "Cleared $name." else "Stored $name in the IDE password safe."
    }

    fun checkEnvironment(includeClaudeCli: Boolean, includeZotero: Boolean): EnvironmentReport {
        val latex = LaTeXToolchainCheck.validate(app.latexEngine)
        return EnvironmentReport(
            latexEngine = app.latexEngine.name,
            latex = CheckResult(latex.found, latex.detail),
            latexInstallUrl = if (latex.found) null else LaTeXToolchainCheck.installUrl(),
            biber = LaTeXToolchainCheck.validateBibliographyBackend("biber").let { CheckResult(it.found, it.detail) },
            bibtex = LaTeXToolchainCheck.validateBibliographyBackend("bibtex").let { CheckResult(it.found, it.detail) },
            aiBackend = app.aiBackend.name,
            rewriteBackendAvailable = project.service<AiRewriteService>().isAvailable(),
            claudeCli = if (includeClaudeCli) {
                val path = project.service<AcadusConfig>().resolveClaudeCliPath(app.claudeCliExecutablePath)
                AgentEngines.check(ClaudeCliEngine.ID, path).let { CheckResult(it.available, it.detail) }
            } else null,
            citationCheckConfigured = project.service<ArsAdapter>().isConfigured(),
            overleafConnected = project.service<OverleafSyncAdapter>().isConfigured(),
            zotero = if (includeZotero) project.service<ZoteroAdapter>().testConnection().let { CheckResult(it.connected, it.detail) } else null
        )
    }

    private fun stringSetting(key: String, scope: String, description: String, get: () -> String, set: (String) -> Unit, choosesExecutable: Boolean = false) =
        Setting(key, scope, "string", description, choosesExecutable = choosesExecutable, get = get, set = set)

    private fun boolSetting(key: String, scope: String, description: String, get: () -> Boolean, set: (Boolean) -> Unit) =
        Setting(key, scope, "boolean", description, listOf("true", "false"), get = { get().toString() }, set = {
            set(it.toBooleanStrictOrNull() ?: toolError("Setting '$key' takes true or false, not '$it'."))
        })

    private fun intSetting(key: String, scope: String, description: String, range: IntRange, get: () -> Int, set: (Int) -> Unit) =
        Setting(key, scope, "integer", "$description Range ${range.first} to ${range.last}.", get = { get().toString() }, set = {
            val n = it.toIntOrNull()?.takeIf { n -> n in range } ?: toolError("Setting '$key' takes an integer from ${range.first} to ${range.last}, not '$it'.")
            set(n)
        })

    private fun <E : Enum<E>> enumSetting(key: String, scope: String, description: String, allowed: List<E>, get: () -> E, set: (E) -> Unit) =
        Setting(key, scope, "enum", description, allowed.map { it.name }, get = { get().name }, set = { raw ->
            set(allowed.firstOrNull { it.name.equals(raw, ignoreCase = true) }
                ?: toolError("Setting '$key' takes one of ${allowed.joinToString { it.name }}, not '$raw'."))
        })
}

class AcadusSettingsToolset : McpToolset {

    @McpTool(name = "acadus_get_settings")
    @McpDescription(
        "Lists every Acadus setting with its scope (ide: Settings > Tools > Acadus for all projects; " +
        "project: this project only), type, current value, allowed values and whether it is writable; " +
        "the effective AI rewrite configuration after .conf layering; and which secrets are stored " +
        "(never their values). AI options beyond these live in .acadus/acadus.conf (HOCON), which you " +
        "can edit as a file."
    )
    suspend fun getSettings(): SettingsReport = acadusCall { SettingsOps(it).report() }

    @McpTool(name = "acadus_update_setting")
    @McpDescription(
        "Changes one Acadus setting by key (see acadus_get_settings), validating the value. Settings " +
        "that choose a program Acadus runs (the Claude CLI paths, the ARS checkout) need the user's " +
        "confirmation unless MCP brave mode is on."
    )
    suspend fun updateSetting(
        @McpDescription("Setting key, for example latexEngine or latexPdfSync.") key: String,
        @McpDescription("New value; enums are case-insensitive, booleans are true or false.") value: String
    ): SettingInfo {
        val choosesExecutable = acadusCall { SettingsOps(it).setting(key).choosesExecutable }
        if (choosesExecutable) {
            confirmWithUser("Acadus: change $key", "An AI agent wants to set the Acadus setting '$key' to:\n$value")
        }
        return acadusCall { SettingsOps(it).update(key, value) }
    }

    @McpTool(name = "acadus_set_secret")
    @McpDescription(
        "Stores a secret in the IDE password safe, or clears it when value is empty: ai_api_key (HTTP " +
        "rewrite backend), overleaf_token (git token of the connected Overleaf remote), or " +
        "overleaf_account_token (default token offered when connecting new remotes). Secrets can't be " +
        "read back through MCP."
    )
    suspend fun setSecret(
        @McpDescription("ai_api_key, overleaf_token or overleaf_account_token.") name: String,
        @McpDescription("Secret value; empty clears it.") value: String
    ): String = acadusCall { SettingsOps(it).setSecret(name, value) }

    @McpTool(name = "acadus_check_environment")
    @McpDescription(
        "Checks the tools Acadus depends on: the configured LaTeX engine on PATH (with an installer link " +
        "if missing), the bibliography backends biber and bibtex, the AI rewrite backend, citation check configuration and Overleaf connection. " +
        "Optionally makes a real headless Claude CLI call (up to a minute) and tests the Zotero connection."
    )
    suspend fun checkEnvironment(
        @McpDescription("Also validate the Claude CLI with a real headless prompt.") includeClaudeCli: Boolean = false,
        @McpDescription("Also test the Zotero local API connection.") includeZotero: Boolean = false
    ): EnvironmentReport = acadusTask("Acadus: checking environment") { project, _ ->
        SettingsOps(project).checkEnvironment(includeClaudeCli, includeZotero)
    }
}
