package com.jetbrains.acadus.ui

import com.intellij.ide.BrowserUtil
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogPanel
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.openapi.ui.Messages
import com.intellij.ui.components.JBScrollPane
import com.intellij.util.IconUtil
import com.intellij.util.ui.JBUI
import com.jetbrains.acadus.AcadusIcons
import com.jetbrains.acadus.engine.latex.LaTeXToolchainCheck
import com.jetbrains.acadus.settings.AcadusConfig
import com.jetbrains.acadus.settings.AcadusSettings
import com.jetbrains.acadus.settings.LaTeXEngine
import com.jetbrains.acadus.settings.OverleafCredentials
import com.jetbrains.acadus.settings.acadusAiRewriteGroup
import com.jetbrains.acadus.settings.acadusLatexEngineRow
import java.awt.CardLayout
import java.awt.Component
import java.awt.Dimension
import java.awt.event.ActionEvent
import javax.swing.Action
import javax.swing.BoxLayout
import javax.swing.JComponent
import javax.swing.JEditorPane
import javax.swing.JLabel
import javax.swing.JPanel
import javax.swing.JPasswordField

/**
 * First-run setup wizard (W-ONB4): introduces Acadus's main features, then collects the global
 * defaults (AI rewrite backend, LaTeX engine, optional Overleaf token) that every new project
 * seeds from via [com.jetbrains.acadus.settings.AcadusProjectSettings.ensureSeeded]. Shown at most
 * once per install, see [AcadusSettings.State.setupWizardShown]. Projects can always override per
 * project later in Settings > Tools > Acadus.
 */
class AcadusSetupWizardDialog(private val project: Project) : DialogWrapper(project, true) {

    private val appState = AcadusSettings.getInstance().state

    private var aiBackend = appState.aiBackend
    private var httpEndpoint = appState.httpEndpointBaseUrl
    private var httpModel = appState.httpModelName
    private var claudeCliExecutablePath = appState.claudeCliExecutablePath
    private var claudeCliModel = appState.claudeCliModel
    private var latexEngine = appState.latexEngine
    private val apiKeyField = JPasswordField(30)
    private val overleafTokenField = JPasswordField(30)

    private lateinit var configurePanel: DialogPanel

    private var onLastPage = false

    private val cardLayout = CardLayout()
    private val cardsHolder = JPanel(cardLayout)

    private inner class NavAction(name: String, private val forward: Boolean) :
        DialogWrapperAction(name) {
        override fun doAction(e: ActionEvent?) {
            if (forward) goForward() else goBack()
        }
    }

    private val backAction = NavAction("Back", forward = false).apply { isEnabled = false }
    private val nextAction = NavAction("Next", forward = true)

    init {
        title = "Welcome to Acadus"
        isResizable = false
        cancelAction.putValue(Action.NAME, "Skip Setup")
        init()
    }

    override fun createCenterPanel(): JComponent {
        cardsHolder.add(JBScrollPane(buildWelcomePage()), "welcome")
        configurePanel = buildConfigurePage()
        cardsHolder.add(JBScrollPane(configurePanel), "configure")
        cardsHolder.preferredSize = Dimension(600, 480)
        return cardsHolder
    }

    override fun createActions(): Array<Action> = arrayOf(cancelAction, backAction, nextAction)

    /** Fixed to a width comfortably inside the dialog so nothing needs to scroll horizontally. */
    private val contentWidth = 520

    private fun buildWelcomePage(): JComponent = JPanel().apply {
        layout = BoxLayout(this, BoxLayout.Y_AXIS)
        border = JBUI.Borders.empty(12)

        add(JLabel(IconUtil.scale(AcadusIcons.ToolWindow, null, 6f)).apply {
            alignmentX = Component.CENTER_ALIGNMENT
        })
        add(JLabel("Welcome to Acadus").apply {
            alignmentX = Component.CENTER_ALIGNMENT
            font = font.deriveFont(java.awt.Font.BOLD, font.size2D + 5f)
            border = JBUI.Borders.empty(8, 0, 14, 0)
        })

        val features = listOf(
            "Provenance graph: tracks which producer script created each figure or value.",
            "Staleness detection: flags figures and numbers whose inputs changed since the last run.",
            "Regenerate and Propagate: one click to rerun producers and update the manuscript.",
            "AI assisted rewrite: proposes reviewable prose edits when numbers change.",
            "Citation checking (ARS): verifies citations against the literature.",
            "Overleaf sync: keeps a connected Overleaf project's git remote up to date."
        )

        // JEditorPane + HTML wraps reliably at construction time; a raw JTextArea's preferred-size
        // trick (setSize then read preferredSize) can compute a zero height before the component is
        // ever realized, collapsing the whole welcome page to just the icon and title.
        val html = """
            <html><body style="width: ${contentWidth}px;">
            <p>Acadus keeps your manuscript in sync with the code and data that produced it.
            Here is a quick tour of what it does:</p>
            <ul>${features.joinToString("") { "<li>$it</li>" }}</ul>
            <p>Next, set a few defaults. Every new project starts from these, and you can
            override any of it per project later in Settings &gt; Tools &gt; Acadus.</p>
            </body></html>
        """.trimIndent()
        add(JEditorPane("text/html", html).apply {
            isEditable = false
            isOpaque = false
            alignmentX = Component.LEFT_ALIGNMENT
        })
    }

    private fun buildConfigurePage(): DialogPanel = com.intellij.ui.dsl.builder.panel {
        acadusAiRewriteGroup(
            aiBackend = ::aiBackend,
            httpEndpoint = ::httpEndpoint,
            httpModel = ::httpModel,
            apiKeyField = apiKeyField,
            claudeCliExecutablePath = ::claudeCliExecutablePath,
            claudeCliModel = ::claudeCliModel,
            onValidateClaudeCli = { path -> validateClaudeCli(path) }
        )
        group("LaTeX") {
            acadusLatexEngineRow(
                latexEngine = ::latexEngine,
                onValidate = { engine -> validateLatexEngine(engine) },
                onInstall = { BrowserUtil.browse(LaTeXToolchainCheck.installUrl()) }
            )
        }
        group("Overleaf (optional)") {
            row("Git token") {
                cell(overleafTokenField)
                    .comment(
                        "Overleaf's account-level git token. Connect a specific project's git URL " +
                            "later from the tool window or Settings > Tools > Acadus."
                    )
            }
        }
    }

    private fun validateLatexEngine(engine: LaTeXEngine) {
        ApplicationManager.getApplication().executeOnPooledThread {
            val result = LaTeXToolchainCheck.validate(engine)
            ApplicationManager.getApplication().invokeLater {
                if (result.found) {
                    Messages.showInfoMessage(cardsHolder, "Found: ${result.detail}", "Acadus: LaTeX toolchain check")
                } else {
                    Messages.showWarningDialog(cardsHolder, "Not found on PATH. ${result.detail}", "Acadus: LaTeX toolchain check")
                }
            }
        }
    }

    private fun validateClaudeCli(executablePath: String) {
        ApplicationManager.getApplication().executeOnPooledThread {
            val result = com.jetbrains.acadus.agents.AgentEngines.check(com.jetbrains.acadus.agents.claudecli.ClaudeCliEngine.ID, executablePath)
            ApplicationManager.getApplication().invokeLater {
                if (result.available) {
                    Messages.showInfoMessage(cardsHolder, result.detail, "Acadus: Claude CLI check")
                } else {
                    Messages.showWarningDialog(cardsHolder, result.detail, "Acadus: Claude CLI check")
                }
            }
        }
    }

    private fun goForward() {
        if (!onLastPage) {
            onLastPage = true
            cardLayout.show(cardsHolder, "configure")
            backAction.isEnabled = true
            nextAction.putValue(Action.NAME, "Finish")
        } else {
            doFinish()
        }
    }

    private fun goBack() {
        if (onLastPage) {
            onLastPage = false
            cardLayout.show(cardsHolder, "welcome")
            backAction.isEnabled = false
            nextAction.putValue(Action.NAME, "Next")
        }
    }

    private fun doFinish() {
        configurePanel.apply()

        AcadusSettings.getInstance().loadState(appState.copy(
            aiBackend = aiBackend,
            httpEndpointBaseUrl = httpEndpoint,
            httpModelName = httpModel,
            claudeCliExecutablePath = claudeCliExecutablePath,
            claudeCliModel = claudeCliModel,
            latexEngine = latexEngine
        ))

        val enteredKey = String(apiKeyField.password).trim()
        if (enteredKey.isNotBlank()) {
            AcadusConfig.getInstance(project).storeApiKey(enteredKey)
        }

        val enteredToken = String(overleafTokenField.password).trim()
        if (enteredToken.isNotBlank()) {
            OverleafCredentials.storeDefaultToken(enteredToken)
        }

        close(OK_EXIT_CODE)
    }
}
