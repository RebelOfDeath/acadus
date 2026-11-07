package com.jetbrains.acadus.engine.latex

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.CapturingProcessHandler
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.diagnostic.thisLogger
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.LocalFileSystem
import com.jetbrains.acadus.engine.PropagationService
import com.jetbrains.acadus.settings.AcadusSettings
import com.jetbrains.acadus.settings.LaTeXEngine
import java.io.File

data class CompilationResult(
    val exitCode: Int,
    val logEntries: List<LaTeXLogEntry>,
    val stdout: String,
    val stderr: String,
    val durationMs: Long,
    /** Why biber or bibtex failed, when it did; the same text is the first entry of [errors]. */
    val bibliographyFailure: String? = null
) {
    /**
     * True when pdflatex produced a PDF, regardless of whether it also logged errors.
     *
     * pdflatex exits 1 (latexmk then exits 12) even when it wrote a PDF — that happens
     * when the document has pre-existing errors (e.g. \mathbb without amssymb) that are
     * unrelated to Acadus but don't prevent output.
     */
    val pdfProduced get() = exitCode == 0 || stdout.contains("Output written on")

    /**
     * Acadus's job is to keep the PDF in sync with propagated values, so "PDF produced" is the
     * success criterion, except when the bibliography step failed: that PDF has every citation
     * undefined, and calling it a success hides the failure.
     */
    val success get() = pdfProduced && bibliographyFailure == null
    val errors get() = logEntries.filter { it.severity == LaTeXLogEntry.Severity.ERROR }
    val warnings get() = logEntries.filter { it.severity == LaTeXLogEntry.Severity.WARNING }
}

@Service(Service.Level.PROJECT)
class LaTeXCompilationService(private val project: Project) {

    fun compile(indicator: ProgressIndicator): CompilationResult {
        val latexProject = project.service<LaTeXProjectService>()
        val rootDoc = latexProject.findRootDocument()
            ?: return failedResult("No root document found")

        val rootName = rootDoc.name
        val workDir = rootDoc.parent?.path ?: project.basePath
            ?: return failedResult("No working directory")

        return compile(rootName, workDir, indicator)
    }

    fun compile(rootFileName: String, workDir: String, indicator: ProgressIndicator): CompilationResult {
        val settings = AcadusSettings.getInstance().state
        val commandLine = buildCommandLine(settings.latexEngine, rootFileName, workDir)
            ?: return failedResult("LaTeX engine not found")

        // Ensure acadus.sty (and its acadus-values.sty back-compat alias) are in the
        // working directory before the engine runs. Both are bundled in plugin resources;
        // users just need \usepackage{acadus} (or the older \usepackage{acadus-values}).
        ensureStyPresent(workDir, "acadus.sty")
        ensureStyPresent(workDir, "acadus-values.sty")

        // Ensure the generated values file exists before compiling. Covers the case where
        // producer outputs already exist on disk (e.g. scripts were run outside Acadus)
        // but propagation has never written acadus-values.tex, which would otherwise leave
        // every \acadusvalue{...} reference unresolved for the whole compile.
        project.service<PropagationService>().ensureValuesFileWritten()

        indicator.text = "Compiling $rootFileName..."

        val timeout = settings.executionTimeoutSeconds
        val startedAt = System.currentTimeMillis()

        // A thin biber made after an earlier lipo failure (see BiberThinCopy) is used from the start.
        val existingThinBiber = if (settings.latexEngine == LaTeXEngine.LATEXMK) {
            biberThinCopy.existingCopy(BiberThinCopy.pathOf(commandLine))
        } else null
        existingThinBiber?.let { BiberThinCopy.routeThrough(commandLine, it) }

        var result = runCompile(commandLine, timeout)

        // latexmk caches the error state from a previous failed run in .fdb_latexmk.
        // On the next invocation it says "Nothing to do / all targets up-to-date" and
        // replays the cached error without re-running pdflatex (exit code 12).
        // Detection: stdout contains the "previous invocation" phrase latexmk prints in that case.
        // Fix: wipe the cached state and retry once so the engine actually runs.
        if (result.exitCode != 0 && result.stdout.contains("gave an error in previous invocation")) {
            indicator.text = "Clearing stale build cache and recompiling…"
            clearLatexmkCache(workDir, rootFileName)
            result = runCompile(commandLine, timeout)
        }

        var bibliography = diagnoseBibliography(result, workDir, rootFileName, startedAt)
        var workaroundNote: String? = null

        // TeX Live's universal macOS biber cannot unpack itself with Xcode 27's lipo. Make a
        // thin copy, route latexmk to it, and rerun once from a clean latexmk state.
        if (bibliography?.lipoSelfExtraction == true && settings.latexEngine == LaTeXEngine.LATEXMK && existingThinBiber == null) {
            indicator.text = "Biber could not start; compiling with a thin copy of it…"
            when (val outcome = biberThinCopy.prepare(BiberThinCopy.pathOf(commandLine))) {
                is BiberThinCopy.Outcome.Ready -> {
                    thisLogger().info("biber failed to self-extract; rerunning latexmk with ${outcome.dir}/biber")
                    BiberThinCopy.routeThrough(commandLine, outcome.dir)
                    clearLatexmkCache(workDir, rootFileName)
                    val rerunStartedAt = System.currentTimeMillis()
                    result = runCompile(commandLine, timeout)
                    bibliography = diagnoseBibliography(result, workDir, rootFileName, rerunStartedAt)
                }
                is BiberThinCopy.Outcome.Unavailable -> workaroundNote = "Acadus could not work around it: ${outcome.reason}."
            }
        }

        val bibliographyMessage = bibliography?.let { listOfNotNull(it.message(), workaroundNote).joinToString(" ") }
        val logContent = readLogFile(workDir, rootFileName)
        val logEntries = if (logContent != null) LaTeXLogParser.parse(logContent) else emptyList()
        refreshOutputs(workDir, rootFileName)
        val entries = bibliographyMessage?.let { listOf(LaTeXLogEntry(LaTeXLogEntry.Severity.ERROR, it)) + logEntries } ?: logEntries
        return CompilationResult(result.exitCode, entries, result.stdout, result.stderr, result.durationMs, bibliographyMessage)
    }

    /** The run's biber/bibtex failure, reading the .blg only if this run wrote it (biber that never starts leaves none). */
    private fun diagnoseBibliography(
        result: RawCompileOutput, workDir: String, rootFileName: String, startedAt: Long
    ): BibliographyBackendFailure? {
        val blgFile = File(workDir, rootFileName.removeSuffix(".tex") + ".blg")
        val blg = blgFile.takeIf { it.isFile && it.lastModified() >= startedAt - 1_000 }
            ?.let { runCatching { it.readText() }.getOrNull() }
        return BibliographyBackendDiagnosis.diagnose(result.stdout + "\n" + result.stderr, blg)
    }

    internal data class RawCompileOutput(val exitCode: Int, val stdout: String, val stderr: String, val durationMs: Long)

    /** Test seams: the process run, whether the engine is installed, and the biber workaround. */
    internal var processRunner: (GeneralCommandLine, Int) -> RawCompileOutput = ::runProcess
    internal var engineAvailable: (LaTeXEngine) -> Boolean = { LaTeXToolchainCheck.validate(it).found }
    internal var biberThinCopy: BiberThinCopy = BiberThinCopy()

    private fun runCompile(commandLine: GeneralCommandLine, timeoutSeconds: Int): RawCompileOutput =
        processRunner(commandLine, timeoutSeconds)

    private fun runProcess(commandLine: GeneralCommandLine, timeoutSeconds: Int): RawCompileOutput {
        val startTime = System.currentTimeMillis()
        return try {
            val handler = CapturingProcessHandler(commandLine)
            val output = handler.runProcess(timeoutSeconds * 1000)
            RawCompileOutput(output.exitCode, output.stdout, output.stderr, System.currentTimeMillis() - startTime)
        } catch (e: Exception) {
            thisLogger().warn("LaTeX compilation failed", e)
            RawCompileOutput(1, "", "Compilation failed: ${e.message}", System.currentTimeMillis() - startTime)
        }
    }

    private fun clearLatexmkCache(workDir: String, rootFileName: String) {
        val baseName = rootFileName.removeSuffix(".tex")
        for (ext in listOf("fdb_latexmk", "fls")) {
            File(workDir, "$baseName.$ext").delete()
        }
    }

    fun resolveToolchainSignature(): String {
        val settings = AcadusSettings.getInstance().state
        val engineName = settings.latexEngine.name.lowercase()

        val version = try {
            val executable = LaTeXToolchainCheck.executableName(settings.latexEngine)
            val cmd = GeneralCommandLine(executable, "--version")
                .withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)
            val handler = CapturingProcessHandler(cmd)
            val output = handler.runProcess(5000)
            if (output.exitCode == 0) {
                output.stdout.lines().firstOrNull()?.trim() ?: "unknown"
            } else {
                "unavailable"
            }
        } catch (_: Exception) {
            "unavailable"
        }

        return "$engineName:$version"
    }

    internal fun buildCommandLine(engine: LaTeXEngine, rootFileName: String, workDir: String): GeneralCommandLine? {
        val args = when (engine) {
            // V0: -synctex=1 for SyncTeX support; latexmk forwards it to the underlying engine
            LaTeXEngine.LATEXMK -> listOf("latexmk", "-pdf", "-interaction=nonstopmode", "-synctex=1", rootFileName)
            LaTeXEngine.PDFLATEX -> listOf("pdflatex", "-interaction=nonstopmode", "-synctex=1", "-file-line-error", rootFileName)
            LaTeXEngine.XELATEX -> listOf("xelatex", "-interaction=nonstopmode", "-synctex=1", "-file-line-error", rootFileName)
            LaTeXEngine.LUALATEX -> listOf("lualatex", "-interaction=nonstopmode", "-synctex=1", "-file-line-error", rootFileName)
        }

        if (!engineAvailable(engine)) return null

        return GeneralCommandLine(args)
            .withWorkDirectory(workDir)
            .withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)
    }

    private fun readLogFile(workDir: String, rootFileName: String): String? {
        val baseName = rootFileName.removeSuffix(".tex")
        val logFile = File(workDir, "$baseName.log")
        return if (logFile.exists()) logFile.readText() else null
    }

    private fun refreshOutputs(workDir: String, rootFileName: String) {
        val baseName = rootFileName.removeSuffix(".tex")
        val fs = LocalFileSystem.getInstance()
        for (ext in listOf("pdf", "aux", "log", "bbl", "blg")) {
            fs.refreshAndFindFileByPath("$workDir/$baseName.$ext")
        }
    }

    /**
     * Extracts [styFileName] from plugin resources into [workDir] if it is absent or outdated.
     *
     * This lets users write \usepackage{acadus} (or the older \usepackage{acadus-values}
     * alias) without manually copying the file. The version comment in the first 10 lines
     * is used to detect stale copies.
     */
    private fun ensureStyPresent(workDir: String, styFileName: String) {
        try {
            val resourceBytes = LaTeXCompilationService::class.java
                .getResourceAsStream("/latex/$styFileName")
                ?.readBytes() ?: return
            val resourceContent = resourceBytes.toString(Charsets.UTF_8)
            val resourceVersion = extractStyVersion(resourceContent)

            val targetFile = File(workDir, styFileName)
            if (targetFile.exists()) {
                val diskVersion = extractStyVersion(targetFile.readText())
                if (diskVersion == resourceVersion) return  // already current
            }

            targetFile.writeBytes(resourceBytes)
            LocalFileSystem.getInstance().refreshAndFindFileByPath(targetFile.absolutePath)
        } catch (e: Exception) {
            thisLogger().warn("Could not ensure $styFileName is present in $workDir", e)
        }
    }

    private fun extractStyVersion(content: String): String {
        return content.lines().take(10)
            .firstOrNull { it.contains("ProvidesPackage") || it.contains("Version") }
            ?: ""
    }

    private fun failedResult(error: String): CompilationResult {
        return CompilationResult(1, emptyList(), "", error, 0)
    }
}
