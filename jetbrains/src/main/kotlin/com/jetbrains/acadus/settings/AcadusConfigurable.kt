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

    override fun getDisplayName() = AcadusBundle.message("settings.displayName")

    override fun createComponent(): JComponent {
        val settings = AcadusSettings.getInstance().state
        manuscriptRoot = settings.manuscriptRoot
        executionTimeout = settings.executionTimeoutSeconds
        aiBackend = settings.aiBackend
        httpEndpoint = settings.httpEndpointBaseUrl
        httpModel = settings.httpModelName
        arsMode = settings.arsMode
        arsExecutablePath = settings.arsExecutablePath
        arsCheckoutPath = settings.arsCheckoutPath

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
        val settings = AcadusSettings.getInstance().state
        return manuscriptRoot != settings.manuscriptRoot ||
            executionTimeout != settings.executionTimeoutSeconds ||
            aiBackend != settings.aiBackend ||
            httpEndpoint != settings.httpEndpointBaseUrl ||
            httpModel != settings.httpModelName ||
            arsMode != settings.arsMode ||
            arsExecutablePath != settings.arsExecutablePath ||
            arsCheckoutPath != settings.arsCheckoutPath
    }

    override fun apply() {
        val settings = AcadusSettings.getInstance()
        settings.loadState(AcadusSettings.State(
            manuscriptRoot = manuscriptRoot,
            executionTimeoutSeconds = executionTimeout,
            aiBackend = aiBackend,
            httpEndpointBaseUrl = httpEndpoint,
            httpModelName = httpModel,
            arsMode = arsMode,
            arsExecutablePath = arsExecutablePath,
            arsCheckoutPath = arsCheckoutPath
        ))
    }

    override fun reset() {
        val settings = AcadusSettings.getInstance().state
        manuscriptRoot = settings.manuscriptRoot
        executionTimeout = settings.executionTimeoutSeconds
        aiBackend = settings.aiBackend
        httpEndpoint = settings.httpEndpointBaseUrl
        httpModel = settings.httpModelName
        arsMode = settings.arsMode
        arsExecutablePath = settings.arsExecutablePath
        arsCheckoutPath = settings.arsCheckoutPath
    }
}
