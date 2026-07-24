package com.jetbrains.acadus.settings

import com.intellij.openapi.components.service
import com.intellij.openapi.options.Configurable
import com.intellij.openapi.project.ProjectManager
import com.intellij.ui.dsl.builder.*
import com.jetbrains.acadus.AcadusBundle
import javax.swing.JComponent
import javax.swing.JPasswordField

class AcadusConfigurable : Configurable {

    override fun getHelpTopic(): String = AcadusWebHelpProvider.TOPIC_SETTINGS


    private var manuscriptRoot = ""
    private var executionTimeout = 300
    // JETBRAINS_AI kept in enum for serialization compatibility but hidden from this combo box.
    private var aiBackend = AiBackend.HTTP
    private var httpEndpoint = ""
    private var httpModel = ""
    private var claudeCliExecutablePath = "claude"
    private var claudeCliModel = ""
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

    private val apiKeyField = JPasswordField(30)
    private var apiKeyChanged = false
    private val overleafTokenField = JPasswordField(30)
    private var overleafTokenChanged = false

    override fun getDisplayName() = AcadusBundle.message("settings.displayName")

    override fun createComponent(): JComponent {
        loadFromSettings()

        return panel {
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

            group("AI Rewrite") {
                row("Backend") {
                    comboBox(listOf(AiBackend.NONE, AiBackend.HTTP, AiBackend.CLAUDE_CLI))
                        .bindItem(::aiBackend.toNullableProperty())
                        .comment("NONE: substitution only. HTTP: OpenAI-compatible endpoint. CLAUDE_CLI: shell out to the claude CLI.")
                }
                row(AcadusBundle.message("settings.httpEndpoint")) {
                    textField().bindText(::httpEndpoint)
                        .comment("Base URL, e.g. https://openrouter.ai/api/v1 or https://api.openai.com/v1")
                }
                row(AcadusBundle.message("settings.httpModel")) {
                    textField().bindText(::httpModel)
                        .comment("Model id, e.g. openai/gpt-4o-mini or gpt-4o")
                }
                row("API Key") {
                    cell(apiKeyField)
                        .comment("Stored in system keychain. Overridden by ACADUS_API_KEY or OPENAI_API_KEY env vars.")
                    apiKeyField.document.addDocumentListener(object : javax.swing.event.DocumentListener {
                        override fun insertUpdate(e: javax.swing.event.DocumentEvent?) { apiKeyChanged = true }
                        override fun removeUpdate(e: javax.swing.event.DocumentEvent?) { apiKeyChanged = true }
                        override fun changedUpdate(e: javax.swing.event.DocumentEvent?) { apiKeyChanged = true }
                    })
                }
                row("") {
                    button("Test connection") {
                        testConnection()
                    }
                    comment("Sends a minimal request to verify the base URL, model, and key.")
                }
                row("Claude CLI path") {
                    textField().bindText(::claudeCliExecutablePath)
                        .comment("Path to the claude binary; \"claude\" relies on it being on PATH.")
                }
                row("Claude CLI model") {
                    textField().bindText(::claudeCliModel)
                        .comment("Model alias/id, e.g. sonnet or opus. Blank uses the CLI's own default.")
                }
            }

            group(AcadusBundle.message("settings.latex.group")) {
                row(AcadusBundle.message("settings.latex.engine")) {
                    comboBox(LaTeXEngine.entries).bindItem(::latexEngine.toNullableProperty())
                }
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

            group("Citation Checking (ARS)") {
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

            group(AcadusBundle.message("settings.overleaf.group")) {
                row(AcadusBundle.message("settings.overleaf.remoteUrl")) {
                    textField().bindText(::overleafRemoteUrl)
                        .comment("From the Overleaf project menu → Git, e.g. https://git.overleaf.com/6512abcburner")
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
        }
    }

    override fun isModified(): Boolean {
        val s = AcadusSettings.getInstance().state
        val project = ProjectManager.getInstance().openProjects.firstOrNull()
        val ps = project?.let { AcadusProjectSettings.getInstance(it).also { p -> p.ensureSeeded() }.state }
        return manuscriptRoot != (ps?.manuscriptRoot ?: s.manuscriptRoot) ||
            executionTimeout != s.executionTimeoutSeconds ||
            aiBackend != s.aiBackend ||
            httpEndpoint != s.httpEndpointBaseUrl ||
            httpModel != s.httpModelName ||
            claudeCliExecutablePath != s.claudeCliExecutablePath ||
            claudeCliModel != s.claudeCliModel ||
            arsMode != s.arsMode ||
            arsExecutablePath != s.arsExecutablePath ||
            arsCheckoutPath != s.arsCheckoutPath ||
            latexEngine != s.latexEngine ||
            autoRegenOnSave != s.autoRegenOnSave ||
            autoRegenMaxSeconds != s.autoRegenMaxSeconds ||
            latexPdfSync != (ps?.latexPdfSync ?: LatexPdfSync.NOTIFY) ||
            latexRootDocument != (ps?.latexRootDocument ?: s.latexRootDocument) ||
            generatedValuesPath != (ps?.generatedValuesPath ?: s.generatedValuesPath) ||
            overleafRemoteUrl != (ps?.overleafRemoteUrl ?: "") ||
            overleafAutoPullMinutes != (ps?.overleafAutoPullMinutes ?: 0) ||
            apiKeyChanged ||
            overleafTokenChanged
    }

    override fun apply() {
        AcadusSettings.getInstance().loadState(AcadusSettings.State(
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
            autoRegenMaxSeconds = autoRegenMaxSeconds
        ))

        val project = ProjectManager.getInstance().openProjects.firstOrNull()
        if (project != null) {
            val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
            ps.manuscriptRoot = manuscriptRoot
            ps.latexRootDocument = latexRootDocument
            ps.generatedValuesPath = generatedValuesPath
            ps.latexPdfSync = latexPdfSync
            ps.overleafRemoteUrl = overleafRemoteUrl
            ps.overleafAutoPullMinutes = overleafAutoPullMinutes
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
        apiKeyChanged = false
        overleafTokenChanged = false
    }

    private fun loadFromSettings() {
        val s = AcadusSettings.getInstance().state
        val project = ProjectManager.getInstance().openProjects.firstOrNull()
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

        if (project != null) {
            val existing = AcadusConfig.getInstance(project).resolveApiKey()
            if (!existing.isNullOrBlank()) apiKeyField.text = existing
            if (overleafRemoteUrl.isNotBlank()) {
                val existingToken = OverleafCredentials.resolveToken(overleafRemoteUrl)
                if (!existingToken.isNullOrBlank()) overleafTokenField.text = existingToken
            }
        }
    }

    private fun syncNow() {
        val project = ProjectManager.getInstance().openProjects.firstOrNull() ?: return
        if (overleafRemoteUrl.isBlank()) {
            javax.swing.JOptionPane.showMessageDialog(
                overleafTokenField,
                "Enter an Overleaf git URL first.",
                "Acadus — Overleaf sync",
                javax.swing.JOptionPane.WARNING_MESSAGE
            )
            return
        }
        com.intellij.openapi.application.ApplicationManager.getApplication().executeOnPooledThread {
            val result = project.service<com.jetbrains.acadus.adapters.OverleafSyncAdapter>()
                .pull(com.intellij.openapi.progress.EmptyProgressIndicator())
            com.intellij.openapi.application.ApplicationManager.getApplication().invokeLater {
                com.jetbrains.acadus.ui.OverleafConflictFlow.run(project, result)
            }
        }
    }

    private fun testConnection() {
        val project = ProjectManager.getInstance().openProjects.firstOrNull() ?: return
        val config = AcadusConfig.getInstance(project)

        val baseUrl = httpEndpoint.ifBlank { runCatching { config.aiBaseUrl() }.getOrDefault("") }
        val model = httpModel.ifBlank { runCatching { config.aiModel() }.getOrDefault("") }
        val enteredKey = String(apiKeyField.password).trim()
        val apiKey = enteredKey.ifBlank { config.resolveApiKey() ?: "" }

        if (baseUrl.isBlank() || model.isBlank() || apiKey.isBlank()) {
            javax.swing.JOptionPane.showMessageDialog(
                apiKeyField,
                "Please fill in the base URL, model, and API key first.",
                "Acadus — test connection",
                javax.swing.JOptionPane.WARNING_MESSAGE
            )
            return
        }

        // Fire test request off the EDT.
        com.intellij.openapi.application.ApplicationManager.getApplication().executeOnPooledThread {
            val result = testRequest(baseUrl, model, apiKey)
            com.intellij.openapi.application.ApplicationManager.getApplication().invokeLater {
                javax.swing.JOptionPane.showMessageDialog(
                    apiKeyField,
                    result,
                    "Acadus — test connection",
                    if (result.startsWith("OK")) javax.swing.JOptionPane.INFORMATION_MESSAGE
                    else javax.swing.JOptionPane.ERROR_MESSAGE
                )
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
            if (code in 200..299) "OK — HTTP $code" else "Error — HTTP $code"
        } catch (e: Exception) {
            "Error — ${e.message}"
        }
    }
}
