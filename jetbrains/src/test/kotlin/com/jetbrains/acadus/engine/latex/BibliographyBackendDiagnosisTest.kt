package com.jetbrains.acadus.engine.latex

import junit.framework.TestCase

/** latexmk output below is trimmed from real TeX Live 2026 runs (macOS, Xcode 27.2). */
class BibliographyBackendDiagnosisTest : TestCase() {

    private val biberLipoStdout = """
        Latexmk: applying rule 'biber report'...
        Run number 1 of rule 'biber report'
        Running 'biber  "report.bcf"'
        Latexmk: Error return from 'biber report'
        Latexmk: Errors, so I did not complete making targets
        Collected error summary (may duplicate other messages):
          biber report: Could not open biber log file 'report.blg'
    """.trimIndent()

    private val biberLipoStderr = """
        Latexmk: Using biber to make bibliography file(s).
        usage: lipo <input_file> <command> [<options> ...]
          command is one of:
            -thin <arch>
        biber: extracting arm64 binary with lipo failed (wstatus=256)
        Latexmk: Could not open biber log file 'report.blg'
    """.trimIndent()

    fun testBiberLipoSelfExtractionFailureIsRecognised() {
        val failure = BibliographyBackendDiagnosis.diagnose(biberLipoStdout + "\n" + biberLipoStderr, null)!!
        assertEquals("biber", failure.tool)
        assertTrue(failure.lipoSelfExtraction)
        assertEquals("arm64", failure.arch)
        assertTrue(failure.message(), failure.message().startsWith("Biber could not start"))
        assertTrue(failure.message(), failure.message().contains("-extract_family"))
    }

    fun testBiberOwnErrorComesFromTheBlg() {
        val stdout = "Latexmk: Error return from 'biber report'\nCollected error summary (may duplicate other messages):\n  biber report: Run of biber failed\n"
        val blg = "[0] Config.pm:307> INFO - This is Biber 2.21\n[45] Utils.pm:410> ERROR - Cannot find 'refs.bib'!\n"
        val failure = BibliographyBackendDiagnosis.diagnose(stdout, blg)!!
        assertFalse(failure.lipoSelfExtraction)
        assertEquals("Biber failed, so citations in the PDF may be undefined: Cannot find 'refs.bib'!", failure.message())
    }

    fun testBibtexErrorUsesItsBlgLine() {
        val stdout = """
            Running 'bibtex  "report.aux"'
            (There was 1 error message)
            Latexmk: Errors, so I did not complete making targets
            Collected error summary (may duplicate other messages):
              bibtex report: Bibtex errors: See file 'report.blg'
        """.trimIndent()
        val blg = "Database file #1: refs.bib\nI was expecting a `,' or a `}'---line 1 of file refs.bib\n : @article{smith2024,\n(There was 1 error message)\n"
        val failure = BibliographyBackendDiagnosis.diagnose(stdout, blg)!!
        assertEquals("bibtex", failure.tool)
        assertEquals("BibTeX failed, so citations in the PDF may be undefined: I was expecting a `,' or a `}'---line 1 of file refs.bib", failure.message())
    }

    fun testBibtexErrorWithoutBlgFallsBackToLatexmksSummary() {
        val stdout = "Collected error summary (may duplicate other messages):\n  pdflatex: Command for 'pdflatex' gave return code 1\n  bibtex report: Bibtex errors: See file 'report.blg'\n"
        val failure = BibliographyBackendDiagnosis.diagnose(stdout, null)!!
        assertEquals("bibtex", failure.tool)
        assertEquals("Bibtex errors: See file 'report.blg'", failure.detail)
    }

    fun testBibtexWarningsAreNotAFailure() {
        val stdout = "Running 'bibtex  \"report.aux\"'\nWarning--I didn't find a database entry for \"nokey\"\n(There was 1 warning)\nLatexmk: All targets (report.pdf) are up-to-date\n"
        assertNull(BibliographyBackendDiagnosis.diagnose(stdout, "Warning--I didn't find a database entry for \"nokey\"\n(There was 1 warning)\n"))
    }

    fun testTexErrorsAloneAreNotABibliographyFailure() {
        val stdout = "! Undefined control sequence.\nl.4 \\foo\nCollected error summary (may duplicate other messages):\n  pdflatex: Command for 'pdflatex' gave return code 1\n"
        assertNull(BibliographyBackendDiagnosis.diagnose(stdout, null))
    }

    fun testLatexmkVetoForAMissingBibFileIsNotAFailure() {
        val stderr = "Latexmk: Using bibtex to make bibliography file(s).\nLatexmk: Veto of running of 'bibtex report' (\$bibtex_use=1)\n"
        assertNull(BibliographyBackendDiagnosis.diagnose(stderr, null))
    }
}
