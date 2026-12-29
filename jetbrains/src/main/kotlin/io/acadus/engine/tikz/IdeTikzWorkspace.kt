package io.acadus.engine.tikz

import com.intellij.execution.ExecutionException
import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.CapturingProcessHandler
import com.intellij.ide.trustedProjects.TrustedProjects
import com.intellij.openapi.application.PathManager
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.components.service
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.progress.EmptyProgressIndicator
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VirtualFile
import io.acadus.engine.PropagationService
import io.acadus.engine.latex.LaTeXBindingParser
import io.acadus.engine.latex.LaTeXProjectService
import io.acadus.engine.latex.TexFiles
import io.acadus.settings.AcadusProjectSettings
import io.acadus.settings.AcadusSettings
import io.acadus.settings.LaTeXEngine
import java.nio.file.Path

/** [TikzWorkspace] over the project's LaTeX services. Called from background threads, never under a read lock. */
class IdeTikzWorkspace(private val project: Project) : TikzWorkspace {

    override val root: Path
        get() = Path.of(project.guessProjectDir()?.path ?: project.basePath ?: ".")

    override val cacheDir: Path
        get() = Path.of(PathManager.getSystemPath(), "acadus", "tikz")

    // An untrusted project's files are read, but no program is run on them.
    override val processes: TikzProcessRunner = TikzProcessRunner { argv, cwd, env, timeoutMs, cancel ->
        if (TrustedProjects.isProjectTrusted(project)) IdeTikzProcessRunner.run(argv, cwd, env, timeoutMs, cancel)
        else TikzProcessResult(-1, startError = true, refusal = UNTRUSTED)
    }

    private fun virtualFile(file: Path): VirtualFile? = LocalFileSystem.getInstance().refreshAndFindFileByNioFile(file)

    private fun path(file: VirtualFile): Path = Path.of(file.path)

    override fun readText(file: Path): String? {
        val cached = LocalFileSystem.getInstance().findFileByNioFile(file)
        val unsaved = cached?.let { vf ->
            ReadAction.compute<String?, RuntimeException> {
                if (vf.isValid) FileDocumentManager.getInstance().getCachedDocument(vf)?.text else null
            }
        }
        if (unsaved != null) return unsaved
        return TikzIo.readBytes(file)?.toString(Charsets.UTF_8)?.replace("\r\n", "\n")
    }

    override fun texFiles(): List<Path> = TexFiles.getInstance(project).all().map(::path)

    override fun rootFor(file: Path): Path? =
        virtualFile(file)?.let { project.service<LaTeXProjectService>().resolveRootFor(it) }?.let(::path)

    override fun rootDocument(): Path? = project.service<LaTeXProjectService>().findRootDocument()?.let(::path)

    override fun includedFiles(rootFile: Path): List<Path> =
        virtualFile(rootFile)?.let { project.service<LaTeXProjectService>().resolveIncludedFiles(it) }?.map(::path).orEmpty()

    override fun values(rootDir: Path): Pair<Map<String, String>, String> {
        // The preview then shows the values as unknown.
        runCatching { project.service<PropagationService>().ensureValuesFileWritten() }
        val setting = AcadusProjectSettings.getInstance(project).generatedValuesPath()
        for (file in listOf(root.resolve(setting), rootDir.resolve("acadus-values.tex"))) {
            val content = readText(file) ?: continue
            return LaTeXBindingParser(project).parseGeneratedValuesContent(content) to content
        }
        return emptyMap<String, String>() to ""
    }

    override fun valuesFiles(rootDir: Path): List<Path> =
        listOf(root.resolve(AcadusProjectSettings.getInstance(project).generatedValuesPath()).normalize()) + super.valuesFiles(rootDir)

    override fun unicodeEngine(): String? = when (AcadusSettings.getInstance().state.latexEngine) {
        LaTeXEngine.LUALATEX -> "lualatex"
        LaTeXEngine.XELATEX -> "xelatex"
        else -> null
    }
}

private const val UNTRUSTED = "This project is not trusted, so Acadus runs no programs on it. Trust the project to compile the picture."

/** Runs TeX and the image converters with the environment of a login shell, so a GUI-started IDE finds them. */
object IdeTikzProcessRunner : TikzProcessRunner {
    override fun run(argv: List<String>, cwd: Path, env: Map<String, String>, timeoutMs: Long, cancel: TikzCancel): TikzProcessResult {
        val command = GeneralCommandLine(argv)
            .withWorkDirectory(cwd.toFile())
            .withEnvironment(env)
            .withCharset(Charsets.UTF_8)
            .withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)
        val handler = try {
            CapturingProcessHandler(command)
        } catch (_: ExecutionException) {
            return TikzProcessResult(-1, startError = true)
        }
        val indicator = EmptyProgressIndicator()
        val stop = cancel.onCancel { indicator.cancel() }
        try {
            val output = handler.runProcessWithProgressIndicator(indicator, timeoutMs.coerceIn(1, Int.MAX_VALUE.toLong()).toInt(), true)
            return TikzProcessResult(output.exitCode, output.stdout, output.isTimeout, output.isCancelled)
        } finally {
            stop()
        }
    }
}
