package io.acadus.settings

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.options.Configurable
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogPanel
import com.intellij.ui.dsl.builder.*
import com.intellij.openapi.options.ConfigurationException
import com.intellij.openapi.ui.Messages
import com.intellij.ui.CheckBoxList
import com.intellij.ui.components.JBLabel
import com.intellij.ui.components.JBPasswordField
import com.intellij.ui.components.JBTextField
import io.acadus.AcadusBundle
import io.acadus.adapters.kb.KbServerKb
import io.acadus.adapters.kb.KbServerResult
import io.acadus.adapters.kb.KbServers
import io.acadus.engine.kb.KbConnection
import io.acadus.engine.kb.KbConnectionKind
import io.acadus.engine.kb.KbServerSession
import io.acadus.engine.kb.KnowledgeBaseException
import io.acadus.engine.kb.KnowledgeBaseService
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
    private var projectRunner = ""
    private var defaultRunner = RunnerKind.ACADUS_EXP
    private var acadusExpExecutable = ""
    private val acadusExpDetected = JBLabel()
    // JETBRAINS_AI kept in enum for serialization compatibility but hidden from this combo box.
    private var aiBackend = AiBackend.CLAUDE_CLI
    private var httpEndpoint = ""
    private var httpModel = ""
    private var claudeCliExecutablePath = "claude"
    private var claudeCliModel = "claude-sonnet-5"
    private var codexExecutablePath = "codex"
    private var agentDefaultEngine = "claude-cli"
    private val agentRoleEngines = mutableMapOf<String, String>()
    private val agentRoleModels = mutableMapOf<String, String>()
    private var latexEngine = LaTeXEngine.LATEXMK
    private var latexRootDocument = ""
    private var generatedValuesPath = "acadus-values.tex"
    private var latexPdfSync = LatexPdfSync.NOTIFY
    private var autoRegenOnSave = false
    private var autoRegenMaxSeconds = 30
    private var rulesFindClaims = RulesFindClaims.ON_REQUEST
    private var rulesOnBroken = RulesOnBroken.FLAG
    private var rewriteOnRegenerate = false
    private var overleafRemoteUrl = ""
    private var overleafAutoPullMinutes = 0
    private var zoteroLocalApiBaseUrl = "http://127.0.0.1:23119"
    private var zoteroAdditionalGroupIds = ""
    private var zoteroBibPath = "references.bib"
    private var implWorktreeRoot = ""
    private var implTimeoutMinutes = 60
    private var implMaxCostUsd = "10.0"
    private var implMcpIde = true
    private var implMcpKb = true
    private var implMcpExp = true
    private var acadusKbExecutablePath = "acadus-kb"
    private var knowledgeBaseBudget = "5.0"
    private var knowledgeBaseExternalPath = ""
    private var languagesMPreference = "matlab"
    private var kbConnection = KbConnectionKind.FOLDER
    private var kbCommand = ""
    private var kbRemoteRoot = ""
    private var kbServerUrl = ""
    private var kbServerSlug = ""

    private val apiKeyField = JPasswordField(30)
    private var apiKeyChanged = false
    private val overleafTokenField = JPasswordField(30)
    private var overleafTokenChanged = false

    // The acadus-kb server sign-in. The token is never loaded into the field: an empty field
    // keeps the stored token, and text in it replaces that token on Apply.
    private val kbServerUrlField = JBTextField()
    private val kbPatField = JBPasswordField()
    private var kbPatChanged = false
    private val kbServerStatus = JBLabel()
    private val kbReadable = CheckBoxList<KbServerKb>()
    private var kbSubscribed = emptySet<String>()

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

            acadusRunnerGroup(
                projectRunner = if (project != null) ::projectRunner else null,
                defaultRunner = ::defaultRunner,
                executablePath = ::acadusExpExecutable,
                projectRoot = project?.basePath?.let { java.io.File(it) },
                detected = acadusExpDetected,
                onInstall = { installAcadusExpFromSettings(acadusExpDetected, project) },
                parent = acadusExpDetected
            )

            group("Execution") {
                row(AcadusBundle.message("settings.executionTimeout")) {
                    intTextField(1..3600).bindIntText(::executionTimeout)
                }
                row {
                    checkBox("Regenerate on save")
                        .bindSelected(::autoRegenOnSave)
                        .comment("Only for producers whose last run took less than the time below.")
                }
                row("Longest last run (seconds)") {
                    intTextField(1..300).bindIntText(::autoRegenMaxSeconds)
                }
            }

            if (project != null) {
                group("Languages") {
                    row("Read .m files as:") {
                        comboBox(listOf("matlab", "octave"), com.intellij.ui.SimpleListCellRenderer.create("") {
                            if (it == "octave") "Octave" else "MATLAB"
                        }).bindItem(::languagesMPreference.toNullableProperty())
                            .comment(
                                "Register Producer writes this run kind for a .m script (acadus.languages.mPreference). " +
                                    "R (.R), Julia (.jl) and Stata (.do) scripts need no setting. These run through acadus-exp."
                            )
                    }
                }
            }

            group(AcadusBundle.message("settings.latex.group")) {
                acadusLatexEngineRow(
                    latexEngine = ::latexEngine,
                    onValidate = { engine -> validateLatexEngine(engine) },
                    onInstall = { com.intellij.ide.BrowserUtil.browse(io.acadus.engine.latex.LaTeXToolchainCheck.installUrl()) }
                )
                row(AcadusBundle.message("settings.latex.rootDocument")) {
                    textField().bindText(::latexRootDocument)
                        .comment(AcadusBundle.message("settings.latex.rootDocumentHint"))
                }
                row(AcadusBundle.message("settings.latex.generatedValues")) {
                    textField().bindText(::generatedValuesPath)
                }
                row(AcadusBundle.message("settings.latex.pdfSync")) {
                    comboBox(LatexPdfSync.entries, SettingsLabels.renderer(SettingsLabels::pdfSync))
                        .bindItem(::latexPdfSync.toNullableProperty())
                        .comment("What happens to the PDF when regenerated values make it out of date.")
                }
            }

            group("Text Rules") {
                row("When new values break a claim:") {
                    comboBox(RulesOnBroken.entries, SettingsLabels.renderer(SettingsLabels::onBroken))
                        .bindItem(::rulesOnBroken.toNullableProperty())
                        .comment("Suggested wording is shown as a diff. Nothing is written without your approval.")
                }
                row("Find claims in the text:") {
                    comboBox(RulesFindClaims.entries, SettingsLabels.renderer(SettingsLabels::findClaims))
                        .bindItem(::rulesFindClaims.toNullableProperty())
                        .comment("A model reads paragraphs that use tracked values and proposes rules. You approve each one.")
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
                showClaudeCliPath = false,
                rewriteOnRegenerate = ::rewriteOnRegenerate
            )

            acadusAgentRolesGroup(
                getDefaultEngine = { agentDefaultEngine },
                setDefaultEngine = { agentDefaultEngine = it },
                roleEngines = agentRoleEngines,
                roleModels = agentRoleModels,
                claudeCliExecutablePath = ::claudeCliExecutablePath,
                codexExecutablePath = ::codexExecutablePath,
                checkEngine = { id, executable -> checkEngine(id, executable) }
            )

            acadusImplementationGroup(
                worktreeRoot = ::implWorktreeRoot,
                timeoutMinutes = ::implTimeoutMinutes,
                maxCostUsd = ::implMaxCostUsd,
                mcpIde = ::implMcpIde,
                mcpKb = ::implMcpKb,
                mcpExp = ::implMcpExp
            )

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
                    knowledgeBaseConnectionRows()
                }
            }
        }
        return panel
    }

    /** How the project reaches its knowledge base, and the org server it signs in to. */
    private fun Panel.knowledgeBaseConnectionRows() {
        separator()
        row("Connection:") {
            comboBox(KbConnectionKind.entries, com.intellij.ui.SimpleListCellRenderer.create("") { it.label })
                .bindItem(::kbConnection.toNullableProperty())
                .comment("Local folder is the default. Command runs acadus-kb through a prefix such as <code>docker exec -i NAME</code>. Server uses a knowledge base hosted on an org server.")
        }
        row("Command prefix:") {
            textField().bindText(::kbCommand)
                .comment("Command connection: the program and arguments that run a command there, for example <code>docker exec -i roham-kb</code> or <code>ssh lab-box</code>. The acadus-kb arguments are appended.")
        }
        row("Knowledge base there:") {
            textField().bindText(::kbRemoteRoot)
                .comment("Command connection: the knowledge base folder as that command sees it, for example <code>/kb</code>.")
        }
        row("Server address:") {
            cell(kbServerUrlField).align(AlignX.FILL).bindText(::kbServerUrl)
                .comment("An acadus-kb org server such as https://kb.example.org. For a server connection and for subscribing your personal knowledge base to shared ones.")
        }
        row("Access token:") {
            cell(kbPatField).align(AlignX.FILL)
                .comment("A personal access token from the server's My tokens page. Stored in the system keychain, never written to a project file or passed on a command line. Leave empty to keep the stored one.")
            kbPatField.document.addDocumentListener(object : javax.swing.event.DocumentListener {
                override fun insertUpdate(e: javax.swing.event.DocumentEvent?) { kbPatChanged = true }
                override fun removeUpdate(e: javax.swing.event.DocumentEvent?) { kbPatChanged = true }
                override fun changedUpdate(e: javax.swing.event.DocumentEvent?) { kbPatChanged = true }
            })
        }
        row("Knowledge base on the server:") {
            textField().bindText(::kbServerSlug)
                .comment("Server connection: the knowledge base's slug, the last part of <code>/kb/&lt;slug&gt;</code> in its address.")
        }
        row("") {
            button("Test connection") { testKbServer() }
            button("Sign out") { signOutOfKbServer() }
            cell(kbServerStatus)
        }
        row("Shared knowledge bases:") {
            scrollCell(kbReadable).align(AlignX.FILL)
                .comment("The knowledge bases your token can read. Checked ones are subscribed to by your personal knowledge base (needs a local folder connection and acadus-kb 2.0.0 or later).")
        }
        row("") {
            button("Refresh List") { refreshKbList() }
            button("Update Subscriptions") { updateKbSubscriptions() }
        }
    }

    private fun kbCurrentToken(): String? = String(kbPatField.password).trim().ifEmpty { null }

    private fun showKbStatus(text: String, ok: Boolean) {
        kbServerStatus.text = text
        kbServerStatus.foreground = if (ok) com.intellij.util.ui.UIUtil.getLabelForeground() else com.intellij.ui.JBColor.RED
    }

    /** Asks `/api/me` who the token is: the typed token, or the stored one when the field is empty. */
    private fun testKbServer() {
        val url = kbServerUrlField.text.trim()
        KbServers.problem(url)?.let { Messages.showWarningDialog(kbServerUrlField, it, "Acadus: server connection"); return }
        val typed = kbCurrentToken()
        ApplicationManager.getApplication().executeOnPooledThread {
            val server = KbServers.normalize(url)!!
            val res = if (typed != null) KbServerSession.client.me(server, typed)
            else KbServerCredentials.resolvePat(server)?.let { KbServerSession.verify(server, it) }
                ?: KbServerResult.Rejected("No access token is stored for $server. Enter one and test again.")
            ApplicationManager.getApplication().invokeLater {
                when (res) {
                    is KbServerResult.Ok -> {
                        val me = res.value
                        showKbStatus("Signed in as ${me.email}; ${me.kbs.size} knowledge base(s) readable.", true)
                        fillKbList(me.kbs)
                    }
                    else -> showKbStatus(res.problem() ?: "The server did not answer.", false)
                }
            }
        }
    }

    private fun signOutOfKbServer() {
        val url = kbServerUrlField.text.trim().let { KbServers.normalize(it) } ?: return
        if (Messages.showYesNoDialog(kbServerUrlField, "Remove the stored access token for $url from the keychain? Your subscriptions stay in acadus-kb.toml, and pulling them needs a token again.", "Acadus: sign out", Messages.getQuestionIcon()) != Messages.YES) return
        ApplicationManager.getApplication().executeOnPooledThread {
            KbServerCredentials.storePat(url, null)
            KbServerSettings.forget(url)
            ApplicationManager.getApplication().invokeLater {
                kbPatField.text = ""
                kbPatChanged = false
                kbPatField.emptyText.text = ""
                showKbStatus("Signed out of $url.", true)
                fillKbList(emptyList())
            }
        }
    }

    private fun fillKbList(kbs: List<KbServerKb>) {
        kbReadable.clear()
        for (kb in kbs) kbReadable.addItem(kb, "${kb.name} (${kb.slug}, ${kb.role})", kb.slug in kbSubscribed)
    }

    /** The readable list, from the typed token or else the stored one. */
    private fun refreshKbList() {
        val url = kbServerUrlField.text.trim()
        KbServers.problem(url)?.let { Messages.showWarningDialog(kbServerUrlField, it, "Acadus: shared knowledge bases"); return }
        val project = project
        val typed = kbCurrentToken()
        ApplicationManager.getApplication().executeOnPooledThread {
            val server = KbServers.normalize(url)!!
            val subscribed = project?.let { KnowledgeBaseService.getInstance(it).subscriptionsOn(server) }.orEmpty()
                .mapNotNull { it.url?.let { u -> KbServers.split(u)?.second } }.toSet()
            val res = if (typed != null) KbServerSession.client.me(server, typed)
            else KbServerCredentials.resolvePat(server)?.let { KbServerSession.verify(server, it) }
                ?: KbServerResult.Rejected("No access token is stored for $server. Enter one first.")
            ApplicationManager.getApplication().invokeLater {
                kbSubscribed = subscribed
                when (res) {
                    is KbServerResult.Ok -> { showKbStatus("Signed in as ${res.value.email}.", true); fillKbList(res.value.kbs) }
                    else -> showKbStatus(res.problem() ?: "The server did not answer.", false)
                }
            }
        }
    }

    /** Subscribes the checked knowledge bases and unsubscribes the unchecked ones that were subscribed. */
    private fun updateKbSubscriptions() {
        val project = project ?: return
        if (isModified()) {
            Messages.showWarningDialog(kbServerUrlField, "Apply your changes first; subscriptions use the saved server address and token.", "Acadus: subscriptions")
            return
        }
        val kb = KnowledgeBaseService.getInstance(project)
        val server = kb.serverUrl()
        if (server == null) {
            Messages.showWarningDialog(kbServerUrlField, "Enter and apply the server address first.", "Acadus: subscriptions")
            return
        }
        val items = (0 until kbReadable.itemsCount).map { kbReadable.getItemAt(it)!! }
        val wanted = items.filter { kbReadable.isItemSelected(it) }
        val unwanted = items.filter { !kbReadable.isItemSelected(it) && it.slug in kbSubscribed }
        ApplicationManager.getApplication().executeOnPooledThread {
            val outcome = runCatching {
                val added = kb.subscribe(server, wanted)
                val names = unwanted.mapNotNull { kb.subscriptionsOn(server).firstOrNull { up -> up.url?.let { u -> KbServers.split(u)?.second } == it.slug }?.name }
                kb.unsubscribe(names)
                "Subscribed to ${added.size} knowledge base(s), unsubscribed from ${names.size}. Pull them with Tools > Acadus > Literature Knowledge Base > Pull Subscribed Knowledge Bases."
            }
            ApplicationManager.getApplication().invokeLater {
                outcome.fold(
                    onSuccess = {
                        kbSubscribed = kb.subscriptionsOn(server).mapNotNull { up -> up.url?.let { u -> KbServers.split(u)?.second } }.toSet()
                        Messages.showInfoMessage(kbServerUrlField, it, "Acadus: subscriptions")
                    },
                    onFailure = { Messages.showErrorDialog(kbServerUrlField, it.message ?: it.toString(), "Acadus: subscriptions") }
                )
            }
        }
    }

    /** Refuses a connection whose required fields are empty or whose server address cannot carry a token. */
    private fun validateKbConnection() {
        when (kbConnection) {
            KbConnectionKind.COMMAND -> if (KbConnection.parsePrefix(kbCommand).isEmpty()) {
                throw ConfigurationException("A command connection needs the command prefix, for example docker exec -i NAME.", "Literature Knowledge Base")
            }
            KbConnectionKind.SERVER -> {
                KbServers.problem(kbServerUrl)?.let { throw ConfigurationException(it, "Literature Knowledge Base") }
                if (kbServerSlug.isBlank()) throw ConfigurationException("A server connection needs the knowledge base's slug.", "Literature Knowledge Base")
            }
            KbConnectionKind.FOLDER -> {}
        }
        if (kbServerUrl.isNotBlank()) KbServers.problem(kbServerUrl)?.let { throw ConfigurationException(it, "Literature Knowledge Base") }
    }

    override fun isModified(): Boolean = panel.isModified() || apiKeyChanged || overleafTokenChanged || kbPatChanged

    override fun apply() {
        panel.apply()
        if (project != null) validateKbConnection()
        overleafRemoteUrl = io.acadus.adapters.OverleafUrlNormalizer.normalize(overleafRemoteUrl)

        AcadusSettings.getInstance().loadState(AcadusSettings.getInstance().state.copy(
            manuscriptRoot = manuscriptRoot,
            executionTimeoutSeconds = executionTimeout,
            aiBackend = aiBackend,
            httpEndpointBaseUrl = httpEndpoint,
            httpModelName = httpModel,
            claudeCliExecutablePath = claudeCliExecutablePath,
            claudeCliModel = claudeCliModel,
            codexExecutablePath = codexExecutablePath.trim().ifBlank { "codex" },
            latexEngine = latexEngine,
            latexRootDocument = latexRootDocument,
            generatedValuesPath = generatedValuesPath,
            autoRegenOnSave = autoRegenOnSave,
            autoRegenMaxSeconds = autoRegenMaxSeconds,
            rulesFindClaims = rulesFindClaims,
            rulesOnBroken = rulesOnBroken,
            rewriteOnRegenerate = rewriteOnRegenerate,
            agentDefaultEngine = agentDefaultEngine.trim().ifBlank { io.acadus.agents.AgentRoleResolver.FALLBACK_ENGINE },
            acadusKbExecutablePath = acadusKbExecutablePath.trim().ifBlank { "acadus-kb" },
            knowledgeBaseBudgetUsd = knowledgeBaseBudget.trim().toDoubleOrNull()?.takeIf { it > 0 } ?: 5.0,
            implementTimeoutMinutes = implTimeoutMinutes.coerceAtLeast(1),
            implementMaxCostUsd = implMaxCostUsd.trim().toDoubleOrNull()?.takeIf { it > 0 } ?: 10.0,
            implementMcpIde = implMcpIde,
            implementMcpKb = implMcpKb,
            implementMcpExp = implMcpExp
        ))
        AcadusRunnerDefaults.getInstance().state.apply {
            runner = RunnerKind.normalize(defaultRunner)
            if (project == null) acadusExpExecutablePath = acadusExpExecutable.trim()
        }
        io.acadus.agents.AgentRoleResolver.saveRows(
            io.acadus.agents.AgentRole.ALL.associateWith { role ->
                agentRoleEngines[role].orEmpty() to agentRoleModels[role].orEmpty()
            }
        )

        if (project != null) {
            AcadusRunnerSettings.getInstance(project).state.apply {
                runner = projectRunner.takeIf { it.isNotBlank() }?.let { RunnerKind.normalize(it) }.orEmpty()
                acadusExpExecutablePath = acadusExpExecutable.trim()
            }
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
            ps.implementationWorktreeRoot = implWorktreeRoot.trim()
            ps.knowledgeBaseExternalPath = knowledgeBaseExternalPath.trim()
            ps.languagesMPreference = languagesMPreference
            ps.knowledgeBaseConnection = kbConnection.id
            ps.knowledgeBaseCommand = kbCommand.trim()
            ps.knowledgeBaseRemoteRoot = kbRemoteRoot.trim()
            ps.knowledgeBaseServerUrl = KbServers.normalize(kbServerUrl).orEmpty()
            ps.knowledgeBaseServerSlug = kbServerSlug.trim()
        }

        if (apiKeyChanged) {
            val enteredKey = String(apiKeyField.password).trim()
            if (project != null) {
                AcadusConfig.getInstance(project).storeApiKey(enteredKey.ifBlank { null })
            }
            apiKeyChanged = false
        }

        if (kbPatChanged) {
            val server = KbServers.normalize(kbServerUrl)
            val entered = String(kbPatField.password).trim()
            if (server != null && entered.isNotEmpty()) {
                KbServerCredentials.storePat(server, entered)
                KbServerSettings.remember(server, newToken = true)
                kbPatField.text = ""
                kbPatField.emptyText.text = "A token is stored; type to replace it"
            }
            kbPatChanged = false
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
        kbPatChanged = false
        kbPatField.text = ""
        kbPatChanged = false
    }

    private fun loadFromSettings() {
        val s = AcadusSettings.getInstance().state
        val ps = project?.let { AcadusProjectSettings.getInstance(it).also { p -> p.ensureSeeded() }.state }

        manuscriptRoot = ps?.manuscriptRoot ?: s.manuscriptRoot
        executionTimeout = s.executionTimeoutSeconds
        defaultRunner = RunnerKind.normalize(AcadusRunnerDefaults.getInstance().state.runner)
        if (project != null) {
            val rs = AcadusRunnerSettings.getInstance(project).state
            projectRunner = rs.runner.takeIf { it.isNotBlank() }?.let { RunnerKind.normalize(it) }.orEmpty()
            acadusExpExecutable = rs.acadusExpExecutablePath
        } else {
            acadusExpExecutable = AcadusRunnerDefaults.getInstance().state.acadusExpExecutablePath
        }
        aiBackend = s.aiBackend
        httpEndpoint = s.httpEndpointBaseUrl
        httpModel = s.httpModelName
        claudeCliExecutablePath = s.claudeCliExecutablePath
        claudeCliModel = s.claudeCliModel
        codexExecutablePath = s.codexExecutablePath
        agentDefaultEngine = s.agentDefaultEngine
        for ((role, row) in io.acadus.agents.AgentRoleResolver.rows()) {
            agentRoleEngines[role] = row.first
            agentRoleModels[role] = row.second
        }
        latexEngine = s.latexEngine
        autoRegenOnSave = s.autoRegenOnSave
        autoRegenMaxSeconds = s.autoRegenMaxSeconds
        rulesFindClaims = s.rulesFindClaims
        rulesOnBroken = s.rulesOnBroken
        rewriteOnRegenerate = s.rewriteOnRegenerate
        latexPdfSync = ps?.latexPdfSync ?: LatexPdfSync.NOTIFY
        latexRootDocument = ps?.latexRootDocument ?: s.latexRootDocument
        generatedValuesPath = ps?.generatedValuesPath ?: s.generatedValuesPath
        overleafRemoteUrl = ps?.overleafRemoteUrl ?: ""
        overleafAutoPullMinutes = ps?.overleafAutoPullMinutes ?: 0
        zoteroLocalApiBaseUrl = ps?.zoteroLocalApiBaseUrl ?: "http://127.0.0.1:23119"
        zoteroAdditionalGroupIds = ps?.zoteroAdditionalGroupIds ?: ""
        zoteroBibPath = ps?.zoteroBibPath ?: "references.bib"
        implWorktreeRoot = ps?.implementationWorktreeRoot ?: ""
        implTimeoutMinutes = s.implementTimeoutMinutes
        implMaxCostUsd = s.implementMaxCostUsd.toString()
        implMcpIde = s.implementMcpIde
        implMcpKb = s.implementMcpKb
        implMcpExp = s.implementMcpExp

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
        languagesMPreference = if (ps?.languagesMPreference.equals("octave", ignoreCase = true)) "octave" else "matlab"
        kbConnection = KbConnectionKind.of(ps?.knowledgeBaseConnection ?: "folder")
        kbCommand = ps?.knowledgeBaseCommand ?: ""
        kbRemoteRoot = ps?.knowledgeBaseRemoteRoot ?: ""
        kbServerUrl = ps?.knowledgeBaseServerUrl ?: ""
        kbServerSlug = ps?.knowledgeBaseServerSlug ?: ""
        if (project != null) {
            val server = KbServers.normalize(kbServerUrl)
            val entry = server?.let { KbServerSettings.entry(it) }
            kbServerStatus.text = when {
                entry == null -> ""
                entry.rejected -> "The server rejected the stored token (expired or revoked). Enter a new one."
                entry.email.isNotBlank() -> "Signed in as ${entry.email}."
                else -> ""
            }
            kbServerStatus.foreground = if (entry?.rejected == true) com.intellij.ui.JBColor.RED else com.intellij.util.ui.UIUtil.getLabelForeground()
            // Whether a token is stored needs PasswordSafe, which stays off the EDT.
            ApplicationManager.getApplication().executeOnPooledThread {
                val stored = server != null && KbServerCredentials.resolvePat(server) != null
                ApplicationManager.getApplication().invokeLater {
                    kbPatField.emptyText.text = if (stored) "A token is stored; type to replace it" else ""
                }
            }
        }
    }

    private fun validateLatexEngine(engine: LaTeXEngine) {
        ApplicationManager.getApplication().executeOnPooledThread {
            val result = io.acadus.engine.latex.LaTeXToolchainCheck.validate(engine)
            ApplicationManager.getApplication().invokeLater {
                if (result.found) {
                    com.intellij.openapi.ui.Messages.showInfoMessage(apiKeyField, "Found: ${result.detail}", "Acadus: LaTeX toolchain check")
                } else {
                    com.intellij.openapi.ui.Messages.showWarningDialog(apiKeyField, "Not found on PATH. ${result.detail}", "Acadus: LaTeX toolchain check")
                }
            }
        }
    }

    /**
     * What the Check button of an engine shows. The CLI engines are checked with the program path as typed.
     * The HTTP engine is checked with the endpoint and key as typed too, resolved the way a rewrite does it.
     */
    private fun checkEngine(engineId: String, executable: String?): io.acadus.agents.EngineStatus {
        val engine = io.acadus.agents.AgentEngines.find(engineId)
        if (engine is io.acadus.agents.openai.OpenAiCompatibleEngine) {
            val config = project?.let { AcadusConfig.getInstance(it) }
            val baseUrl = config?.resolveHttpBaseUrl(httpEndpoint) ?: httpEndpoint
            val enteredKey = String(apiKeyField.password).trim()
            val key = enteredKey.ifBlank { config?.resolveApiKey() ?: AcadusConfig.resolveApiKeyGlobal().orEmpty() }
            return engine.checkConnection(baseUrl, key)
        }
        return io.acadus.agents.AgentEngines.check(engineId, executable)
    }

    private fun testZoteroConnection() {
        val project = this.project ?: return
        ApplicationManager.getApplication().executeOnPooledThread {
            val result = project.service<io.acadus.adapters.ZoteroAdapter>().testConnection()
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
            val result = project.service<io.acadus.adapters.OverleafSyncAdapter>()
                .pull(com.intellij.openapi.progress.EmptyProgressIndicator())
            ApplicationManager.getApplication().invokeLater {
                io.acadus.ui.OverleafConflictFlow.run(project, result)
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
