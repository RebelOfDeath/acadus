package com.jetbrains.acadus.settings

import com.intellij.openapi.options.Configurable
import com.intellij.ui.dsl.builder.*
import com.jetbrains.acadus.AcadusBundle
import javax.swing.JComponent

class AcadusConfigurable : Configurable {

    private var manuscriptRoot = ""
    private var executionTimeout = 300
    private var aiBackend = AiBackend.NONE
    private var httpEndpoint = ""
    private var httpModel = ""
    private var arsMode = ArsMode.OFF
    private var arsExecutablePath = ""
    private var arsCheckoutPath = ""
    private var latexEngine = LaTeXEngine.LATEXMK
    private var compileAfterPropagate = false
    private var latexRootDocument = ""
    private var generatedValuesPath = "acadus-values.tex"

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
            }

            group("AI Rewrite") {
                row(AcadusBundle.message("settings.aiBackend")) {
                    comboBox(AiBackend.entries).bindItem(::aiBackend.toNullableProperty())
                }
                row(AcadusBundle.message("settings.httpEndpoint")) {
                    textField().bindText(::httpEndpoint)
                }
                row(AcadusBundle.message("settings.httpModel")) {
                    textField().bindText(::httpModel)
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
                row {
                    checkBox(AcadusBundle.message("settings.latex.compileAfterPropagate"))
                        .bindSelected(::compileAfterPropagate)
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
        }
    }

    override fun isModified(): Boolean {
        val s = AcadusSettings.getInstance().state
        return manuscriptRoot != s.manuscriptRoot ||
            executionTimeout != s.executionTimeoutSeconds ||
            aiBackend != s.aiBackend ||
            httpEndpoint != s.httpEndpointBaseUrl ||
            httpModel != s.httpModelName ||
            arsMode != s.arsMode ||
            arsExecutablePath != s.arsExecutablePath ||
            arsCheckoutPath != s.arsCheckoutPath ||
            latexEngine != s.latexEngine ||
            compileAfterPropagate != s.compileAfterPropagate ||
            latexRootDocument != s.latexRootDocument ||
            generatedValuesPath != s.generatedValuesPath
    }

    override fun apply() {
        AcadusSettings.getInstance().loadState(AcadusSettings.State(
            manuscriptRoot = manuscriptRoot,
            executionTimeoutSeconds = executionTimeout,
            aiBackend = aiBackend,
            httpEndpointBaseUrl = httpEndpoint,
            httpModelName = httpModel,
            arsMode = arsMode,
            arsExecutablePath = arsExecutablePath,
            arsCheckoutPath = arsCheckoutPath,
            latexEngine = latexEngine,
            compileAfterPropagate = compileAfterPropagate,
            latexRootDocument = latexRootDocument,
            generatedValuesPath = generatedValuesPath
        ))
    }

    override fun reset() {
        loadFromSettings()
    }

    private fun loadFromSettings() {
        val s = AcadusSettings.getInstance().state
        manuscriptRoot = s.manuscriptRoot
        executionTimeout = s.executionTimeoutSeconds
        aiBackend = s.aiBackend
        httpEndpoint = s.httpEndpointBaseUrl
        httpModel = s.httpModelName
        arsMode = s.arsMode
        arsExecutablePath = s.arsExecutablePath
        arsCheckoutPath = s.arsCheckoutPath
        latexEngine = s.latexEngine
        compileAfterPropagate = s.compileAfterPropagate
        latexRootDocument = s.latexRootDocument
        generatedValuesPath = s.generatedValuesPath
    }
}
