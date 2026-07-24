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
