package com.jetbrains.acadus.settings

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.options.Configurable
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogPanel
import com.intellij.ui.dsl.builder.*
import com.jetbrains.acadus.AcadusBundle
import javax.swing.JComponent
import javax.swing.JPasswordField

/**
 * Settings > Tools > Acadus. Registered as a project configurable, so [openedFor] is the project
 * whose settings dialog this is; IDE-wide fields go to [AcadusSettings], project fields to that
 * project. The default project ("Settings for New Projects") gets no project fields, since its
 * state would be copied into every new project, Overleaf remote included.
 */
class AcadusConfigurable(openedFor: Project) : Configurable {

    private val project: Project? = openedFor.takeUnless { it.isDefault }


    override fun getHelpTopic(): String = AcadusWebHelpProvider.TOPIC_SETTINGS

    private lateinit var panel: DialogPanel


    private var manuscriptRoot = ""
    private var executionTimeout = 300
    // JETBRAINS_AI kept in enum for serialization compatibility but hidden from this combo box.
    private var aiBackend = AiBackend.CLAUDE_CLI
    private var httpEndpoint = ""
    private var httpModel = ""
    private var claudeCliExecutablePath = "claude"
    private var claudeCliModel = "claude-sonnet-5"
    private var arsMode = ArsMode.OFF
    private var arsExecutablePath = ""
    private var arsCheckoutPath = ""
    private var latexEngine = LaTeXEngine.LATEXMK
    private var latexRootDocument = ""
    private var generatedValuesPath = "acadus-values.tex"
    private var latexPdfSync = LatexPdfSync.NOTIFY
    private var autoRegenOnSave = false
    private var autoRegenMaxSeconds = 30
    private var overleafRemoteUrl = ""
    private var overleafAutoPullMinutes = 0
    private var zoteroLocalApiBaseUrl = "http://127.0.0.1:23119"
    private var zoteroAdditionalGroupIds = ""
    private var zoteroBibPath = "references.bib"
    private var acadusKbExecutablePath = "acadus-kb"
    private var knowledgeBaseBudget = "5.0"
    private var knowledgeBaseExternalPath = ""

    private val apiKeyField = JPasswordField(30)
    private var apiKeyChanged = false
    private val overleafTokenField = JPasswordField(30)
    private var overleafTokenChanged = false

    override fun getDisplayName() = AcadusBundle.message("settings.displayName")

    override fun createComponent(): JComponent {
        loadFromSettings()

        panel = panel {
            row {
                comment("Settings for this project and, where marked, for every project.")
                browserLink("Every setting, explained", AcadusWebHelpProvider.urlFor(AcadusWebHelpProvider.TOPIC_SETTINGS))
            }
            group("Manuscript") {
                row(AcadusBundle.message("settings.manuscriptRoot")) {
                    textField().bindText(::manuscriptRoot)
                }
            }

            group("Execution") {
                row(AcadusBundle.message("settings.executionTimeout")) {
                    intTextField(1..3600).bindIntText(::executionTimeout)
                }
                row {
                    checkBox("Regenerate on save (opt-in, default off)")
                        .bindSelected(::autoRegenOnSave)
                        .comment("Only fires for producers whose last run took under N seconds.")
                }
                row("Max run time for auto-regen (s)") {
                    intTextField(1..300).bindIntText(::autoRegenMaxSeconds)
                }
            }

            apiKeyField.document.addDocumentListener(object : javax.swing.event.DocumentListener {
                override fun insertUpdate(e: javax.swing.event.DocumentEvent?) { apiKeyChanged = true }
                override fun removeUpdate(e: javax.swing.event.DocumentEvent?) { apiKeyChanged = true }
                override fun changedUpdate(e: javax.swing.event.DocumentEvent?) { apiKeyChanged = true }
            })
            acadusAiRewriteGroup(
                aiBackend = ::aiBackend,
                httpEndpoint = ::httpEndpoint,
                httpModel = ::httpModel,
                apiKeyField = apiKeyField,
                claudeCliExecutablePath = ::claudeCliExecutablePath,
                claudeCliModel = ::claudeCliModel,
                onTestConnection = { testConnection() },
                onValidateClaudeCli = { path -> validateClaudeCli(path) }
            )

            group(AcadusBundle.message("settings.latex.group")) {
                acadusLatexEngineRow(
                    latexEngine = ::latexEngine,
                    onValidate = { engine -> validateLatexEngine(engine) },
                    onInstall = { com.intellij.ide.BrowserUtil.browse(com.jetbrains.acadus.engine.latex.LaTeXToolchainCheck.installUrl()) }
                )
                row(AcadusBundle.message("settings.latex.rootDocument")) {
                    textField().bindText(::latexRootDocument)
                        .comment(AcadusBundle.message("settings.latex.rootDocumentHint"))
                }
                row(AcadusBundle.message("settings.latex.generatedValues")) {
                    textField().bindText(::generatedValuesPath)
                }
                row("PDF sync") {
                    comboBox(LatexPdfSync.entries).bindItem(::latexPdfSync.toNullableProperty())
                        .comment("OFF: never, NOTIFY: show balloon, AUTO: compile automatically")
                }
            }

            collapsibleGroup("Citation Checking (ARS)") {
                row(AcadusBundle.message("settings.arsMode")) {
                    comboBox(ArsMode.entries).bindItem(::arsMode.toNullableProperty())
                }
                row(AcadusBundle.message("settings.arsExecutablePath")) {
                    textField().bindText(::arsExecutablePath)
                }
                row(AcadusBundle.message("settings.arsCheckoutPath")) {
                    textField().bindText(::arsCheckoutPath)
                }
                row {
                    comment(AcadusBundle.message("settings.arsLicenseNotice"))
                }
            }

            collapsibleGroup(AcadusBundle.message("settings.overleaf.group")) {
                row(AcadusBundle.message("settings.overleaf.remoteUrl")) {
                    textField().bindText(::overleafRemoteUrl)
                        .comment(
                            "Paste the git URL from the Overleaf project menu (Git), just the project id, " +
                                "or https://git@git.overleaf.com/&lt;project id&gt;. All three work."
                        )
                }
                row(AcadusBundle.message("settings.overleaf.token")) {
                    cell(overleafTokenField)
                        .comment("Stored in system keychain, never written to a project file.")
                    overleafTokenField.document.addDocumentListener(object : javax.swing.event.DocumentListener {
                        override fun insertUpdate(e: javax.swing.event.DocumentEvent?) { overleafTokenChanged = true }
                        override fun removeUpdate(e: javax.swing.event.DocumentEvent?) { overleafTokenChanged = true }
                        override fun changedUpdate(e: javax.swing.event.DocumentEvent?) { overleafTokenChanged = true }
                    })
                }
                row(AcadusBundle.message("settings.overleaf.autoPull")) {
                    intTextField(0..1440).bindIntText(::overleafAutoPullMinutes)
                }
                row("") {
                    button("Sync now") {
                        syncNow()
                    }
                    comment("Pulls from Overleaf immediately; review any conflicts found.")
                }
            }

            collapsibleGroup(AcadusBundle.message("settings.zotero.group")) {
                row(AcadusBundle.message("settings.zotero.localApiBaseUrl")) {
                    textField().bindText(::zoteroLocalApiBaseUrl)
                        .comment("Reachable while Zotero is running with Settings > Advanced > \"Allow other applications\" enabled.")
                }
                row {
                    comment(
                        "Your personal library and every group library you belong to are discovered " +
                            "automatically and browsable side by side in the Zotero tool window tab."
                    )
                }
                row(AcadusBundle.message("settings.zotero.additionalGroupIds")) {
                    textField().bindText(::zoteroAdditionalGroupIds)
                        .comment("Comma-separated group ids. Only needed if a group you belong to doesn't show up on its own.")
                }
                row(AcadusBundle.message("settings.zotero.bibPath")) {
                    textField().bindText(::zoteroBibPath)
                        .comment("Relative to the LaTeX root document's folder (or the manuscript root/project root if none exists yet). Acadus only touches the entries it added here.")
                }
                row("") {
                    button("Test connection") {
                        testZoteroConnection()
                    }
                }
            }

            collapsibleGroup("Literature Knowledge Base") {
                row {
                    comment(
                        "An optional acadus-kb knowledge base of the project's papers. It lives in " +
                            "acadus.knowledge-base.path from .acadus/acadus.conf (default literature/) and is on " +
                            "once acadus-kb.toml exists there."
                    )
                }
                row("acadus-kb executable:") {
                    textField().bindText(::acadusKbExecutablePath)
                        .comment("A bare name is looked up on PATH and in ~/.local/bin, where uv tool install puts it.")
                }
                row("Budget per sync or add (USD):") {
                    textField().bindText(::knowledgeBaseBudget)
                        .validationOnApply { if ((it.text.trim().toDoubleOrNull() ?: 0.0) > 0) null else error("Enter an amount above 0.") }
                        .comment("Each sync or add started from the IDE or by an agent stops starting model calls at this amount.")
                }
                if (project != null) {
                    row("External knowledge base:") {
                        textField().bindText(::knowledgeBaseExternalPath)
                            .comment("Absolute path of a knowledge base outside the project, for you only. Empty uses the in-project folder.")
                    }
                }
            }
        }
        return panel
    }

    override fun isModified(): Boolean = panel.isModified() || apiKeyChanged || overleafTokenChanged

    override fun apply() {
        panel.apply()
        overleafRemoteUrl = com.jetbrains.acadus.adapters.OverleafUrlNormalizer.normalize(overleafRemoteUrl)

        AcadusSettings.getInstance().loadState(AcadusSettings.getInstance().state.copy(
            manuscriptRoot = manuscriptRoot,
            executionTimeoutSeconds = executionTimeout,
            aiBackend = aiBackend,
            httpEndpointBaseUrl = httpEndpoint,
            httpModelName = httpModel,
            claudeCliExecutablePath = claudeCliExecutablePath,
            claudeCliModel = claudeCliModel,
            arsMode = arsMode,
            arsExecutablePath = arsExecutablePath,
            arsCheckoutPath = arsCheckoutPath,
            latexEngine = latexEngine,
            latexRootDocument = latexRootDocument,
            generatedValuesPath = generatedValuesPath,
            autoRegenOnSave = autoRegenOnSave,
            autoRegenMaxSeconds = autoRegenMaxSeconds,
            acadusKbExecutablePath = acadusKbExecutablePath.trim().ifBlank { "acadus-kb" },
            knowledgeBaseBudgetUsd = knowledgeBaseBudget.trim().toDoubleOrNull()?.takeIf { it > 0 } ?: 5.0
        ))

        if (project != null) {
            val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
            ps.manuscriptRoot = manuscriptRoot
            ps.latexRootDocument = latexRootDocument
            ps.generatedValuesPath = generatedValuesPath
            ps.latexPdfSync = latexPdfSync
            ps.overleafRemoteUrl = overleafRemoteUrl
            ps.overleafAutoPullMinutes = overleafAutoPullMinutes
            ps.zoteroLocalApiBaseUrl = zoteroLocalApiBaseUrl
            ps.zoteroAdditionalGroupIds = zoteroAdditionalGroupIds
            ps.zoteroBibPath = zoteroBibPath
            ps.knowledgeBaseExternalPath = knowledgeBaseExternalPath.trim()
        }

        if (apiKeyChanged) {
            val enteredKey = String(apiKeyField.password).trim()
            if (project != null) {
                AcadusConfig.getInstance(project).storeApiKey(enteredKey.ifBlank { null })
            }
            apiKeyChanged = false
        }

        if (overleafTokenChanged) {
            val enteredToken = String(overleafTokenField.password).trim()
            if (overleafRemoteUrl.isNotBlank()) {
                OverleafCredentials.storeToken(overleafRemoteUrl, enteredToken.ifBlank { null })
            }
            overleafTokenChanged = false
        }
    }

    override fun reset() {
        loadFromSettings()
        panel.reset()
        apiKeyChanged = false
        overleafTokenChanged = false
    }

    private fun loadFromSettings() {
        val s = AcadusSettings.getInstance().state
        val ps = project?.let { AcadusProjectSettings.getInstance(it).also { p -> p.ensureSeeded() }.state }

        manuscriptRoot = ps?.manuscriptRoot ?: s.manuscriptRoot
        executionTimeout = s.executionTimeoutSeconds
        aiBackend = s.aiBackend
        httpEndpoint = s.httpEndpointBaseUrl
        httpModel = s.httpModelName
        claudeCliExecutablePath = s.claudeCliExecutablePath
        claudeCliModel = s.claudeCliModel
        arsMode = s.arsMode
        arsExecutablePath = s.arsExecutablePath
        arsCheckoutPath = s.arsCheckoutPath
        latexEngine = s.latexEngine
        autoRegenOnSave = s.autoRegenOnSave
        autoRegenMaxSeconds = s.autoRegenMaxSeconds
        latexPdfSync = ps?.latexPdfSync ?: LatexPdfSync.NOTIFY
        latexRootDocument = ps?.latexRootDocument ?: s.latexRootDocument
        generatedValuesPath = ps?.generatedValuesPath ?: s.generatedValuesPath
        overleafRemoteUrl = ps?.overleafRemoteUrl ?: ""
        overleafAutoPullMinutes = ps?.overleafAutoPullMinutes ?: 0
        zoteroLocalApiBaseUrl = ps?.zoteroLocalApiBaseUrl ?: "http://127.0.0.1:23119"
        zoteroAdditionalGroupIds = ps?.zoteroAdditionalGroupIds ?: ""
        zoteroBibPath = ps?.zoteroBibPath ?: "references.bib"

        if (project != null) {
            // PasswordSafe access can hit the native keychain and is a "slow operation" the
            // platform asserts against on EDT -- reset() runs inside a ReadAction the Settings
            // dialog drives on EDT, so credential lookups must happen on a background thread and
            // populate the fields once they're back, rather than blocking reset() itself.
            val remoteUrl = overleafRemoteUrl
            ApplicationManager.getApplication().executeOnPooledThread {
                val existingKey = AcadusConfig.getInstance(project).resolveApiKey()
                val existingToken = if (remoteUrl.isNotBlank()) OverleafCredentials.resolveToken(remoteUrl) else null
                val tokenToShow = existingToken ?: OverleafCredentials.resolveDefaultToken()
                ApplicationManager.getApplication().invokeLater {
                    if (!existingKey.isNullOrBlank()) apiKeyField.text = existingKey
                    if (!tokenToShow.isNullOrBlank()) overleafTokenField.text = tokenToShow
                }
            }
        }
        acadusKbExecutablePath = s.acadusKbExecutablePath
        knowledgeBaseBudget = s.knowledgeBaseBudgetUsd.toString()
        knowledgeBaseExternalPath = ps?.knowledgeBaseExternalPath ?: ""
    }

    private fun validateLatexEngine(engine: LaTeXEngine) {
        ApplicationManager.getApplication().executeOnPooledThread {
            val result = com.jetbrains.acadus.engine.latex.LaTeXToolchainCheck.validate(engine)
            ApplicationManager.getApplication().invokeLater {
                if (result.found) {
                    com.intellij.openapi.ui.Messages.showInfoMessage(apiKeyField, "Found: ${result.detail}", "Acadus: LaTeX toolchain check")
                } else {
                    com.intellij.openapi.ui.Messages.showWarningDialog(apiKeyField, "Not found on PATH. ${result.detail}", "Acadus: LaTeX toolchain check")
                }
            }
        }
    }

    private fun validateClaudeCli(executablePath: String) {
        ApplicationManager.getApplication().executeOnPooledThread {
            val result = com.jetbrains.acadus.adapters.ClaudeCliCheck.validate(executablePath)
            ApplicationManager.getApplication().invokeLater {
                if (result.ok) {
                    com.intellij.openapi.ui.Messages.showInfoMessage(apiKeyField, result.detail, "Acadus: Claude CLI check")
                } else {
                    com.intellij.openapi.ui.Messages.showWarningDialog(apiKeyField, result.detail, "Acadus: Claude CLI check")
                }
            }
        }
    }

    private fun testZoteroConnection() {
        val project = this.project ?: return
        ApplicationManager.getApplication().executeOnPooledThread {
            val result = project.service<com.jetbrains.acadus.adapters.ZoteroAdapter>().testConnection()
            ApplicationManager.getApplication().invokeLater {
                if (result.connected) {
                    com.intellij.openapi.ui.Messages.showInfoMessage(apiKeyField, result.detail, "Acadus: Zotero connection")
                } else {
                    com.intellij.openapi.ui.Messages.showWarningDialog(apiKeyField, result.detail, "Acadus: Zotero connection")
                }
            }
        }
    }

    private fun syncNow() {
        val project = this.project ?: return
        if (overleafRemoteUrl.isBlank()) {
            com.intellij.openapi.ui.Messages.showWarningDialog(overleafTokenField, "Enter an Overleaf git URL first.", "Acadus: Overleaf sync")
            return
        }
        ApplicationManager.getApplication().executeOnPooledThread {
            val result = project.service<com.jetbrains.acadus.adapters.OverleafSyncAdapter>()
                .pull(com.intellij.openapi.progress.EmptyProgressIndicator())
            ApplicationManager.getApplication().invokeLater {
                com.jetbrains.acadus.ui.OverleafConflictFlow.run(project, result)
            }
        }
    }

    private fun testConnection() {
        val project = this.project ?: return
        val config = AcadusConfig.getInstance(project)

        // Same resolution as AiRewriteService, so the test hits the endpoint rewrites will use.
        val baseUrl = config.resolveHttpBaseUrl(httpEndpoint)
        val model = config.resolveHttpModel(httpModel)
        val enteredKey = String(apiKeyField.password).trim()
        val apiKey = enteredKey.ifBlank { config.resolveApiKey() ?: "" }

        if (baseUrl.isBlank() || model.isBlank() || apiKey.isBlank()) {
            com.intellij.openapi.ui.Messages.showWarningDialog(apiKeyField, "Please fill in the base URL, model, and API key first.", "Acadus: test connection")
            return
        }

        // Fire test request off the EDT.
        ApplicationManager.getApplication().executeOnPooledThread {
            val result = testRequest(baseUrl, model, apiKey)
            ApplicationManager.getApplication().invokeLater {
                if (result.startsWith("OK")) {
                    com.intellij.openapi.ui.Messages.showInfoMessage(apiKeyField, result, "Acadus: test connection")
                } else {
                    com.intellij.openapi.ui.Messages.showErrorDialog(apiKeyField, result, "Acadus: test connection")
                }
            }
        }
    }

    private fun testRequest(baseUrl: String, model: String, apiKey: String): String {
        return try {
            val url = java.net.URI(baseUrl.trimEnd('/') + "/chat/completions").toURL()
            val conn = url.openConnection() as java.net.HttpURLConnection
            conn.requestMethod = "POST"
            conn.setRequestProperty("Content-Type", "application/json")
            conn.setRequestProperty("Authorization", "Bearer $apiKey")
            conn.doOutput = true
            conn.connectTimeout = 10_000
            conn.readTimeout = 15_000
            val body = """{"model":"$model","messages":[{"role":"user","content":"ping"}],"max_tokens":1}"""
            conn.outputStream.use { it.write(body.toByteArray()) }
            val code = conn.responseCode
            if (code in 200..299) "OK: HTTP $code" else "Error: HTTP $code"
        } catch (e: Exception) {
            "Error: ${e.message}"
        }
    }
}
