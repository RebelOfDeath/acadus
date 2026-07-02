package com.jetbrains.acadus.settings

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.PersistentStateComponent
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.State
import com.intellij.openapi.components.Storage

/** Kept for serialization compatibility; JETBRAINS_AI is hidden from the settings UI. */
enum class AiBackend { NONE, JETBRAINS_AI, HTTP }
enum class ArsMode { OFF, CLAUDE_CLI, LOCAL_SCRIPTS }
enum class LaTeXEngine { LATEXMK, PDFLATEX, XELATEX, LUALATEX }

@State(name = "AcadusSettings", storages = [Storage("acadus.xml")])
@Service(Service.Level.APP)
class AcadusSettings : PersistentStateComponent<AcadusSettings.State> {

    data class State(
        var manuscriptRoot: String = "paper/",
        var executionTimeoutSeconds: Int = 300,
        // Default to HTTP so a fresh install tries the AI backend when a key is available.
        var aiBackend: AiBackend = AiBackend.HTTP,
        var httpEndpointBaseUrl: String = "",
        var httpModelName: String = "",
        var arsMode: ArsMode = ArsMode.OFF,
        var arsExecutablePath: String = "",
        var arsCheckoutPath: String = "",
        var latexEngine: LaTeXEngine = LaTeXEngine.LATEXMK,
        var compileAfterPropagate: Boolean = false,
        var latexRootDocument: String = "",
        var generatedValuesPath: String = "acadus-values.tex",
        // Q3: auto-regenerate on save; only for fast producers (< autoRegenMaxSeconds).
        var autoRegenOnSave: Boolean = false,
        var autoRegenMaxSeconds: Int = 30
    )

    private var myState = State()

    override fun getState(): State = myState
    override fun loadState(state: State) { myState = state }

    companion object {
        fun getInstance(): AcadusSettings =
            ApplicationManager.getApplication().getService(AcadusSettings::class.java)
    }
}
