package io.acadus.ui

import com.intellij.ide.BrowserUtil
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogPanel
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.openapi.ui.Messages
import com.intellij.ui.components.JBScrollPane
import com.intellij.util.IconUtil
import com.intellij.util.ui.JBUI
import io.acadus.AcadusIcons
import io.acadus.engine.latex.LaTeXToolchainCheck
import io.acadus.settings.AcadusConfig
import io.acadus.settings.AcadusSettings
import io.acadus.settings.LaTeXEngine
import io.acadus.settings.OverleafCredentials
import io.acadus.settings.acadusAiRewriteGroup
import io.acadus.settings.acadusLatexEngineRow
import java.awt.CardLayout
import java.awt.event.ActionEvent
import javax.swing.Action
import javax.swing.JComponent
import javax.swing.JPanel
import javax.swing.JPasswordField

/**
 * First-run setup wizard (W-ONB4): introduces Acadus's main features, then collects the global
 * defaults (AI rewrite backend, LaTeX engine, optional Overleaf token) that every new project
 * seeds from via [io.acadus.settings.AcadusProjectSettings.ensureSeeded]. Shown at most
 * once per install, see [AcadusSettings.State.setupWizardShown]. Projects can always override per
 * project later in Settings > Tools > Acadus.
 */
class AcadusSetupWizardDialog(private val project: Project) : DialogWrapper(project, true) {

    companion object {
        /** What the welcome page lists, one line each. */
        internal val WELCOME_FEATURES = listOf(
            "Track results" to "Each figure and number in the paper is tied to the script that produced it.",
            "See what is out of date" to "When code or data change, the results that depend on them are marked stale.",
            "Regenerate" to "One action reruns what is stale and writes the new values into the manuscript.",
            "Review rewrites" to "When a number changes, an AI proposes new wording for the sentence, for you to approve.",
            "Sync with Overleaf" to "A connected Overleaf project is pulled and pushed through git."
        )
    }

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
        cancelAction.putValue(Action.NAME, "Skip Setup")
        init()
    }

    override fun createCenterPanel(): JComponent {
        cardsHolder.add(verticalScroll(buildWelcomePage()), "welcome")
        configurePanel = buildConfigurePage()
        cardsHolder.add(verticalScroll(configurePanel), "configure")
        cardsHolder.preferredSize = JBUI.size(760, 540)
        return cardsHolder
    }

    /** Comments wrap to the dialog's width instead of running off its right edge. */
    private fun verticalScroll(content: JComponent) = JBScrollPane(
        content, JBScrollPane.VERTICAL_SCROLLBAR_AS_NEEDED, JBScrollPane.HORIZONTAL_SCROLLBAR_NEVER
    ).apply { border = JBUI.Borders.empty() }

    override fun createActions(): Array<Action> = arrayOf(cancelAction, backAction, nextAction)

    /**
     * The welcome page, built with the UI DSL so it uses the IDE's font. It was an HTML editor pane,
     * which drew in a serif font, kept a text caret, and sat in the right half of the page.
     */
    private fun buildWelcomePage(): JComponent = com.intellij.ui.dsl.builder.panel {
        row {
            icon(IconUtil.scale(AcadusIcons.ToolWindow, null, 3f))
            label("Welcome to Acadus").applyToComponent { font = JBUI.Fonts.label(18f).asBold() }
        }.bottomGap(com.intellij.ui.dsl.builder.BottomGap.SMALL)
        row {
            text(
                "Acadus keeps the numbers and figures of your manuscript tied to the scripts and data that produced them.",
                maxLineLength = com.intellij.ui.dsl.builder.MAX_LINE_LENGTH_WORD_WRAP
            )
        }
        for ((title, description) in WELCOME_FEATURES) {
            row {
                text("<b>$title.</b> $description", maxLineLength = com.intellij.ui.dsl.builder.MAX_LINE_LENGTH_WORD_WRAP)
            }
        }
        row {
            comment(
                "Next: the defaults every new project starts from. Each project can change them later in " +
                    "Settings > Tools > Acadus.",
                maxLineLength = com.intellij.ui.dsl.builder.MAX_LINE_LENGTH_WORD_WRAP
            )
        }.topGap(com.intellij.ui.dsl.builder.TopGap.MEDIUM)
    }.withBorder(JBUI.Borders.empty(12, 16))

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
            val result = io.acadus.agents.AgentEngines.check(io.acadus.agents.claudecli.ClaudeCliEngine.ID, executablePath)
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
