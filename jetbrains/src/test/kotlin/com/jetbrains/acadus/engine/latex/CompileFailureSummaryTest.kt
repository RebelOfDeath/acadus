package com.jetbrains.acadus.engine.latex

import junit.framework.TestCase

/** The compile-failure notification used to show latexmk's last, uninformative stderr line. */
class CompileFailureSummaryTest : TestCase() {

    private fun result(stdout: String = "", stderr: String = "", errors: List<LaTeXLogEntry> = emptyList()) =
        CompilationResult(exitCode = 12, logEntries = errors, stdout = stdout, stderr = stderr, durationMs = 10)

    fun testAParsedErrorWins() {
        val summary = LaTeXPdfSyncService.failureSummary(
            result(errors = listOf(LaTeXLogEntry(LaTeXLogEntry.Severity.ERROR, "Undefined control sequence.", line = 42)))
        )
        assertEquals("Line 42: Undefined control sequence.", summary)
    }

    fun testTheTexErrorLineAndItsLineNumberAreUsed() {
        val stdout = "(./main.tex\n! LaTeX Error: File `icml2026.sty' not found.\n\nType X to quit.\nl.15 \\usepackage\n"
        assertEquals("Line 15: LaTeX Error: File `icml2026.sty' not found.", LaTeXPdfSyncService.failureSummary(result(stdout = stdout)))
    }

    fun testLatexmkBoilerplateIsSkipped() {
        val stderr = "Latexmk: Sometimes, the -f option can be used to get latexmk\n  to try to force complete processing.\nLatexmk: Errors, so I did not complete making targets\n"
        assertEquals("Latexmk: Errors, so I did not complete making targets", LaTeXPdfSyncService.failureSummary(result(stderr = stderr)))
    }

    fun testNothingUsefulFallsBackToTheLog() {
        assertEquals("LaTeX did not produce a PDF; open the log for details.", LaTeXPdfSyncService.failureSummary(result()))
    }
}
