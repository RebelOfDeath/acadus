package com.jetbrains.acadus.engine.latex

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.CapturingProcessHandler
import com.jetbrains.acadus.settings.LaTeXEngine

/**
 * Checks whether the selected LaTeX engine is actually runnable on this machine, and points at
 * the right distribution to install when it is not. Acadus does not attempt to run an installer
 * itself: a LaTeX distribution is a multi-hundred-megabyte, platform-specific install that may
 * need elevated privileges, so this hands off to the official installer page instead, the same
 * pattern already used for suggesting TeXiFy IDEA.
 */
object LaTeXToolchainCheck {

    data class Result(val found: Boolean, val detail: String)

    fun executableName(engine: LaTeXEngine): String = when (engine) {
        LaTeXEngine.LATEXMK -> "latexmk"
        LaTeXEngine.PDFLATEX -> "pdflatex"
        LaTeXEngine.XELATEX -> "xelatex"
        LaTeXEngine.LUALATEX -> "lualatex"
    }

    fun validate(engine: LaTeXEngine): Result {
        val executable = executableName(engine)
        return try {
            val cmd = GeneralCommandLine(executable, "--version")
                .withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)
            val output = CapturingProcessHandler(cmd).runProcess(5_000)
            val firstLine = output.stdout.lineSequence().firstOrNull { it.isNotBlank() }
                ?: output.stderr.lineSequence().firstOrNull { it.isNotBlank() }
            if (firstLine != null) Result(true, firstLine.trim()) else Result(false, "$executable did not respond")
        } catch (e: Exception) {
            Result(false, "$executable not found on PATH")
        }
    }

    /**
     * Whether the bibliography backend [tool] (`biber` or `bibtex`) runs. A missing tool only
     * matters for projects that use it, so the detail says so. For a universal macOS biber that
     * cannot unpack itself (see [BiberThinCopy]) this makes or reuses the thin copy that latexmk
     * compiles use, and reports found when that copy runs.
     */
    fun validateBibliographyBackend(
        tool: String,
        path: String? = com.intellij.util.EnvironmentUtil.getValue("PATH"),
        thinCopy: BiberThinCopy = BiberThinCopy()
    ): Result {
        val output = try {
            val cmd = GeneralCommandLine(tool, "--version")
                .withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)
            CapturingProcessHandler(cmd).runProcess(30_000)
        } catch (_: Exception) {
            val usedBy = if (tool == "biber") "biblatex with backend=biber" else "\\bibliography with BibTeX"
            return Result(false, "$tool not found on PATH; only projects using $usedBy need it")
        }
        val text = output.stdout + "\n" + output.stderr
        val diagnosis = BibliographyBackendDiagnosis.diagnose(text, null)
        if (tool == "biber" && diagnosis?.lipoSelfExtraction == true) {
            return when (val outcome = thinCopy.prepare(path)) {
                is BiberThinCopy.Outcome.Ready -> Result(
                    true,
                    "biber cannot start on its own (${BibliographyBackendFailure.LIPO_EXPLANATION}) " +
                        "Acadus compiles with latexmk using the thin copy at ${outcome.dir.path}/biber."
                )
                is BiberThinCopy.Outcome.Unavailable -> Result(
                    false,
                    "biber cannot start. ${BibliographyBackendFailure.LIPO_EXPLANATION} Acadus could not work around it: ${outcome.reason}."
                )
            }
        }
        val firstLine = text.lineSequence().map { it.trim() }.firstOrNull { it.isNotEmpty() }
        return when {
            output.exitCode == 0 && firstLine != null -> Result(true, firstLine)
            firstLine != null -> Result(false, "$tool --version failed: $firstLine")
            else -> Result(false, "$tool did not respond")
        }
    }

    /** Official installer page for the current OS. All four engines ship together in one distribution. */
    fun installUrl(): String {
        val os = System.getProperty("os.name").lowercase()
        return when {
            os.contains("mac") -> "https://tug.org/mactex/"
            os.contains("win") -> "https://miktex.org/download"
            else -> "https://tug.org/texlive/"
        }
    }
}
