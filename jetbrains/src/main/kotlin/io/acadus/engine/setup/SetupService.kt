package io.acadus.engine.setup

import com.intellij.execution.configurations.PathEnvironmentVariableUtil
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.VfsUtilCore
import com.intellij.openapi.vfs.VirtualFile
import io.acadus.adapters.BibSyncService
import io.acadus.adapters.exp.AcadusExpCli
import io.acadus.adapters.kb.AcadusKbCli
import io.acadus.agents.AgentRoleResolver
import io.acadus.engine.AcadusProjectDetector
import io.acadus.engine.kb.KnowledgeBaseService
import io.acadus.engine.latex.LaTeXProjectService
import io.acadus.engine.latex.LaTeXToolchainCheck
import io.acadus.engine.latex.TexFiles
import io.acadus.engine.latex.projectBibFiles
import io.acadus.settings.AcadusConfig
import io.acadus.settings.AcadusProjectSettings
import io.acadus.settings.AcadusSettings
import io.acadus.settings.AiBackend
import java.io.File

/**
 * The manuscript a project already has. [root] is its folder, project-relative, `.` for the project folder itself;
 * [document] is the project-relative path of the root document.
 */
data class FoundManuscript(val root: String, val document: String)

/**
 * What Acadus can do in this project and what each part still needs. It only looks: no file is written, no
 * process is started, and a project without `.acadus/` works the same. TypeScript: `SetupService`.
 */
@Service(Service.Level.PROJECT)
class SetupService(private val project: Project) {

    /** The features with the state of each, in the order of the list. Reads files, so never on the UI thread. */
    fun status(): List<FeatureStatus> = SetupCatalogue.instance.status(facts())

    /** Everything that holds now. A check that fails counts as "does not hold". */
    fun facts(): Set<SetupFact> = SetupFact.entries.filterTo(mutableSetOf()) { runCatching { holds(it) }.getOrDefault(false) }

    private fun holds(fact: SetupFact): Boolean = when (fact) {
        SetupFact.PROJECT -> AcadusProjectDetector.hasManifest(project)
        SetupFact.TRACKED_MANUSCRIPT -> isManuscriptTracked()
        SetupFact.MANUSCRIPT -> TexFiles.getInstance(project).all().isNotEmpty()
        SetupFact.BIBLIOGRAPHY -> project.service<BibSyncService>().bibliographyFiles().isNotEmpty() || projectBibFiles(project).isNotEmpty()
        SetupFact.LATEX -> isExecutable(LaTeXToolchainCheck.executableName(AcadusSettings.getInstance().state.latexEngine))
        SetupFact.ACADUS_KB -> AcadusKbCli.resolveExecutable(AcadusSettings.getInstance().state.acadusKbExecutablePath) != null
        SetupFact.KNOWLEDGE_BASE -> KnowledgeBaseService.getInstance(project).isPresent()
        SetupFact.ACADUS_EXP -> AcadusExpCli.resolve(project) != null
        SetupFact.EXPERIMENTS -> acadusFile("experiments")?.list().orEmpty().any { it.endsWith(".yaml") || it.endsWith(".yml") }
        SetupFact.OVERLEAF -> AcadusProjectSettings.getInstance(project).state.overleafRemoteUrl.isNotBlank()
        SetupFact.REWRITER -> hasRewriter()
        SetupFact.RULES -> acadusFile("rules.json")?.isFile == true
    }

    /** The manuscript that is already in the project, found by its root document. */
    fun findManuscript(): FoundManuscript? {
        val base = project.guessProjectDir() ?: return null
        val document = project.service<LaTeXProjectService>().findRootDocument() ?: return null
        val path = VfsUtilCore.getRelativePath(document, base) ?: return null
        return FoundManuscript(path.substringBeforeLast('/', "."), path)
    }

    private fun acadusFile(name: String): File? = project.basePath?.let { File(it, ".acadus/$name") }

    private fun isManuscriptTracked(): Boolean {
        val files = TexFiles.getInstance(project).all()
        return ReadAction.compute<Boolean, RuntimeException> {
            files.mapNotNull { it.parent }.distinct().any { it.findChild("acadus.sty") != null } ||
                files.any { TRACKED_TEXT.containsMatchIn(text(it)) }
        }
    }

    private fun text(file: VirtualFile): String = runCatching { String(file.contentsToByteArray(), Charsets.UTF_8) }.getOrDefault("")

    private fun hasRewriter(): Boolean {
        val config = AcadusConfig.getInstance(project)
        val settings = AcadusSettings.getInstance().state
        return when (AgentRoleResolver.rewriteBackend(project)) {
            AiBackend.CLAUDE_CLI -> isExecutable(config.resolveClaudeCliPath(settings.claudeCliExecutablePath))
            AiBackend.HTTP -> config.resolveHttpBaseUrl(settings.httpEndpointBaseUrl).isNotBlank()
            else -> false
        }
    }

    /** A path as it is, a bare name through the login shell's PATH. */
    private fun isExecutable(name: String): Boolean = when {
        name.isBlank() -> false
        name.contains(File.separatorChar) -> File(name).canExecute()
        else -> PathEnvironmentVariableUtil.findInPath(name) != null
    }

    companion object {
        /** The text of a manuscript that uses tracked values or figures. */
        private val TRACKED_TEXT = Regex("""\\usepackage(\[[^\]]*])?\{acadus}|\\acadusvalue\b|%\s*acadus:figure\b""")

        fun getInstance(project: Project): SetupService = project.service()
    }
}
