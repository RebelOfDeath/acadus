package io.acadus.settings

import com.intellij.openapi.components.*
import com.intellij.openapi.project.Project

enum class LatexPdfSync { OFF, NOTIFY, AUTO }

/**
 * Per-project settings (W3). Stored in .idea/acadus.xml so each project has its own
 * manuscript root, LaTeX document, etc. Seeded from app-level settings on first access
 * so existing users lose nothing when upgrading.
 */
@State(name = "AcadusProjectSettings", storages = [Storage("acadus.xml")])
@Service(Service.Level.PROJECT)
class AcadusProjectSettings(private val project: Project) :
    PersistentStateComponent<AcadusProjectSettings.State> {

    data class State(
        var manuscriptRoot: String = "",
        var latexRootDocument: String = "",
        // Id of the PaperTemplate (engine.PaperTemplate) the manuscript was scaffolded with —
        // "plain" if none. Read/written by the wizard and the template migration feature.
        var paperTemplate: String = "plain",
        var generatedValuesPath: String = DEFAULT_GENERATED_VALUES_PATH,
        var latexPdfSync: LatexPdfSync = LatexPdfSync.NOTIFY,
        var compileAfterPropagate: Boolean = false,
        var seededFromAppSettings: Boolean = false,
        var doNotAskAboutInit: Boolean = false,
        var missingValuesFileDismissed: Boolean = false,
        // ONB1: onboarding state
        var onboardingDismissed: Boolean = false,
        var onboardingPropagated: Boolean = false,
        var onboardingApproved: Boolean = false,
        var onboardingCompiled: Boolean = false,
        var texifySuggestionDismissed: Boolean = false,
        // Overleaf sync: remote is the git-token URL from Overleaf's project menu;
        // lastSyncedCommit is the shadow clone's HEAD as of the last conflict-free sync.
        var overleafRemoteUrl: String = "",
        var overleafLastSyncedCommit: String = "",
        var overleafAutoPullMinutes: Int = 0,
        // Zotero: local API first (M03.01) — reachable while the desktop Zotero client is
        // running with Settings > Advanced > "Allow other applications" enabled, no API key
        // required. Group libraries are read-only until write-back is designed. The personal
        // library and every group library are all browsable at once (ZoteroAdapter.fetchLibraries);
        // this is only a fallback for a group that doesn't show up via that auto-discovery.
        var zoteroLocalApiBaseUrl: String = "http://127.0.0.1:23119",
        var zoteroAdditionalGroupIds: String = "",
        // .bib file Acadus propagates tracked references into, relative to the project root.
        var zoteroBibPath: String = "references.bib",
        // A knowledge base outside the project, as an absolute path. Per user, since the path is
        // machine-specific; overrides acadus.knowledge-base.path in .acadus/acadus.conf.
        var knowledgeBaseExternalPath: String = "",
        // Where implement jobs get their git worktrees. Blank means <project parent>/.acadus-worktrees/<project>/.
        var implementationWorktreeRoot: String = "",
        // The project directory and acadus-kb version agents were last connected for, so a moved
        // project or an upgraded acadus-kb shows up as needing a reconnect.
        var knowledgeBaseAgentsConnectedPath: String = "",
        var knowledgeBaseAgentsConnectedVersion: String = "",
        // How the knowledge base is reached: "folder" (the default, everything above), "command"
        // (the acadus-kb CLI runs through a prefix such as `docker exec -i NAME`, with the
        // knowledge base at knowledgeBaseRemoteRoot as that command sees it), or "server" (a
        // hosted knowledge base: knowledgeBaseServerUrl plus knowledgeBaseServerSlug).
        var knowledgeBaseConnection: String = "folder",
        var knowledgeBaseCommand: String = "",
        var knowledgeBaseRemoteRoot: String = "",
        // The org server this project signs in to, for a server connection and for subscribing
        // the personal knowledge base to shared ones. The token is in PasswordSafe, by address.
        var knowledgeBaseServerUrl: String = "",
        var knowledgeBaseServerSlug: String = "",
        // The run kind Register Producer writes for a .m script: "matlab" (the default) or "octave".
        // Called acadus.languages.mPreference in the VS Code extension.
        var languagesMPreference: String = "matlab"
    )

    private var myState = State()

    override fun getState(): State = myState
    override fun loadState(state: State) { myState = state }

    /** Lazily seeds from app-level settings the first time this project accesses settings. */
    fun ensureSeeded() {
        if (myState.seededFromAppSettings) return
        val app = AcadusSettings.getInstance().state
        if (myState.manuscriptRoot.isBlank() && app.manuscriptRoot.isNotBlank()) {
            myState.manuscriptRoot = app.manuscriptRoot
        }
        if (myState.latexRootDocument.isBlank() && app.latexRootDocument.isNotBlank()) {
            myState.latexRootDocument = app.latexRootDocument
        }
        if (myState.generatedValuesPath == DEFAULT_GENERATED_VALUES_PATH && app.generatedValuesPath.isNotBlank()) {
            myState.generatedValuesPath = app.generatedValuesPath
        }
        myState.compileAfterPropagate = app.compileAfterPropagate
        myState.seededFromAppSettings = true
    }

    /**
     * Project-relative path of the generated values file. The single place it is resolved, so
     * the writer, the binding parser, PDF sync and Overleaf sync can't disagree about which file
     * that is. The IDE-wide copy in [AcadusSettings] only seeds new projects.
     */
    fun generatedValuesPath(): String {
        ensureSeeded()
        return myState.generatedValuesPath.trim().ifBlank { DEFAULT_GENERATED_VALUES_PATH }
    }

    /**
     * Id of the manuscript's venue template: the recorded one, or for a project that records
     * none (a fresh clone, say), the one whose files the manuscript folder holds.
     */
    fun paperTemplate(): String {
        ensureSeeded()
        val recorded = myState.paperTemplate
        if (recorded != io.acadus.engine.PaperTemplate.PLAIN.id) return recorded
        val base = project.basePath ?: return recorded
        val dir = java.io.File(base, myState.manuscriptRoot.trim().ifBlank { "paper/" })
        return io.acadus.engine.PaperTemplate.detect(dir)?.id ?: recorded
    }

    /** `matlab` or `octave`: what a `.m` script is read as. Any other stored value reads as `matlab`. */
    fun languagesMPreference(): String = if (myState.languagesMPreference.trim().equals("octave", ignoreCase = true)) "octave" else "matlab"

    companion object {
        const val DEFAULT_GENERATED_VALUES_PATH = "acadus-values.tex"

        fun getInstance(project: Project): AcadusProjectSettings = project.service()
    }
}
