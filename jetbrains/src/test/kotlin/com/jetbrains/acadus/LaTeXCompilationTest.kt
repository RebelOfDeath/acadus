package com.jetbrains.acadus

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.engine.latex.LaTeXCompilationService
import com.jetbrains.acadus.engine.latex.LaTeXLogParser
import com.jetbrains.acadus.engine.latex.LaTeXLogEntry
import com.jetbrains.acadus.engine.latex.LaTeXToolchainCheck
import com.jetbrains.acadus.settings.LaTeXEngine

class LaTeXCompilationTest : BasePlatformTestCase() {

    fun testParseLatexError() {
        val log = """
            This is pdfTeX, Version 3.14159265-2.6-1.40.21
            (/usr/local/texlive/2024/texmf-dist/tex/latex/base/article.cls)
            ! Undefined control sequence.
            l.15 \badcommand
                            {arg}
            ?
        """.trimIndent()

        val entries = LaTeXLogParser.parse(log)

        val errors = entries.filter { it.severity == LaTeXLogEntry.Severity.ERROR }
        assertEquals(1, errors.size)
        assertTrue(errors[0].message.contains("Undefined control sequence"))
        assertEquals(15, errors[0].line)
    }

    fun testParseMultipleErrors() {
        val log = """
            ! Missing $ inserted.
            l.10 some math
            ! Undefined control sequence.
            l.25 \foo
        """.trimIndent()

        val entries = LaTeXLogParser.parse(log)
        val errors = entries.filter { it.severity == LaTeXLogEntry.Severity.ERROR }
        assertEquals(2, errors.size)
        assertEquals(10, errors[0].line)
        assertEquals(25, errors[1].line)
    }

    fun testParseUndefinedReference() {
        val log = """
            LaTeX Warning: Reference `fig:missing' on page 3 undefined on input line 42.
            LaTeX Warning: Reference `sec:intro' on page 1 undefined on input line 10.
        """.trimIndent()

        val entries = LaTeXLogParser.parse(log)
        val warnings = entries.filter { it.severity == LaTeXLogEntry.Severity.WARNING }
        assertEquals(2, warnings.size)
        assertTrue(warnings[0].message.contains("fig:missing"))
        assertTrue(warnings[1].message.contains("sec:intro"))
    }

    fun testParseUndefinedCitation() {
        val log = """
            LaTeX Warning: Citation `smith2024' on page 5 undefined on input line 88.
        """.trimIndent()

        val entries = LaTeXLogParser.parse(log)
        assertEquals(1, entries.size)
        assertTrue(entries[0].message.contains("smith2024"))
        assertEquals(LaTeXLogEntry.Severity.WARNING, entries[0].severity)
    }

    fun testParseOverfullBox() {
        val log = """
            Overfull \hbox (15.2pt too wide) in paragraph at lines 42--45
        """.trimIndent()

        val entries = LaTeXLogParser.parse(log)
        assertEquals(1, entries.size)
        assertTrue(entries[0].message.contains("15.2pt"))
        assertEquals(42, entries[0].line)
    }

    fun testParseCleanLog() {
        val log = """
            This is pdfTeX, Version 3.14159265
            Output written on main.pdf (10 pages, 204800 bytes).
            Transcript written on main.log.
        """.trimIndent()

        val entries = LaTeXLogParser.parse(log)
        assertEquals(0, entries.size)
    }

    fun testParseMixedLog() {
        val log = """
            This is pdfTeX, Version 3.14159265
            ! Missing $ inserted.
            l.10 x_1
            LaTeX Warning: Citation `jones2023' on page 2 undefined on input line 55.
            LaTeX Warning: Reference `fig:results' on page 3 undefined on input line 60.
            Overfull \hbox (5.0pt too wide) in paragraph at lines 70--72
            Output written on main.pdf (5 pages).
        """.trimIndent()

        val entries = LaTeXLogParser.parse(log)
        assertEquals(4, entries.size)

        val errors = entries.filter { it.severity == LaTeXLogEntry.Severity.ERROR }
        val warnings = entries.filter { it.severity == LaTeXLogEntry.Severity.WARNING }
        assertEquals(1, errors.size)
        assertEquals(3, warnings.size)
    }

    fun testBuildCommandLineLatexmk() {
        // Skip (rather than fail) when latexmk isn't on PATH, e.g. on a CI runner with no LaTeX
        // toolchain installed — buildCommandLine() intentionally returns null in that case (it's
        // the real "engine not found" contract PropagationService relies on), so there's nothing
        // for this test to verify. AssumptionViolatedException isn't usable here: these tests run
        // via JUnit38ClassRunner (JUnit3-style TestCase), which has no concept of a skipped test
        // and reports it as a failure.
        if (!LaTeXToolchainCheck.validate(LaTeXEngine.LATEXMK).found) return
        val service = LaTeXCompilationService(project)
        val cmd = service.buildCommandLine(LaTeXEngine.LATEXMK, "main.tex", "/tmp/project")

        assertNotNull(cmd)
        val cmdList = cmd!!.commandLineString
        assertTrue("Should use latexmk", cmdList.contains("latexmk"))
        assertTrue("Should use -pdf", cmdList.contains("-pdf"))
        assertTrue("Should use nonstopmode", cmdList.contains("-interaction=nonstopmode"))
        assertTrue("Should include file", cmdList.contains("main.tex"))
    }

    fun testBuildCommandLinePdflatex() {
        if (!LaTeXToolchainCheck.validate(LaTeXEngine.PDFLATEX).found) return
        val service = LaTeXCompilationService(project)
        val cmd = service.buildCommandLine(LaTeXEngine.PDFLATEX, "paper.tex", "/tmp/project")

        assertNotNull(cmd)
        val cmdList = cmd!!.commandLineString
        assertTrue("Should use pdflatex", cmdList.contains("pdflatex"))
        assertTrue("Should use nonstopmode", cmdList.contains("-interaction=nonstopmode"))
    }

    fun testBuildCommandLineXelatex() {
        if (!LaTeXToolchainCheck.validate(LaTeXEngine.XELATEX).found) return
        val service = LaTeXCompilationService(project)
        val cmd = service.buildCommandLine(LaTeXEngine.XELATEX, "main.tex", "/tmp")

        assertNotNull(cmd)
        assertTrue(cmd!!.commandLineString.contains("xelatex"))
    }

    fun testBuildCommandLineLualatex() {
        if (!LaTeXToolchainCheck.validate(LaTeXEngine.LUALATEX).found) return
        val service = LaTeXCompilationService(project)
        val cmd = service.buildCommandLine(LaTeXEngine.LUALATEX, "main.tex", "/tmp")

        assertNotNull(cmd)
        assertTrue(cmd!!.commandLineString.contains("lualatex"))
    }

    fun testToolchainSignature() {
        val service = LaTeXCompilationService(project)
        val sig = service.resolveToolchainSignature()

        assertNotNull(sig)
        assertTrue("Should start with engine name", sig.startsWith("latexmk:"))
    }
}
