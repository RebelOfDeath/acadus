package com.jetbrains.acadus.engine.latex

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.openapi.progress.EmptyProgressIndicator
import com.intellij.openapi.util.io.FileUtil
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.settings.AcadusSettings
import com.jetbrains.acadus.settings.LaTeXEngine
import java.io.File

/** A compile whose bibliography step fails is reported, and the thin-biber workaround is used when it applies. */
class BibliographyCompileTest : BasePlatformTestCase() {

    private lateinit var workDir: File
    private lateinit var scratch: File
    private lateinit var savedEngine: LaTeXEngine
    /** The PATH latexmk was given on each run (null: inherited unchanged), captured at call time. */
    private val runs = mutableListOf<String?>()

    override fun setUp() {
        super.setUp()
        scratch = FileUtil.createTempDirectory("acadus-bib-compile", null)
        workDir = File(scratch, "paper").apply { mkdirs() }
        File(workDir, "report.tex").writeText("\\documentclass{article}\\begin{document}\\cite{smith2024}\\end{document}\n")
        savedEngine = AcadusSettings.getInstance().state.latexEngine
        AcadusSettings.getInstance().state.latexEngine = LaTeXEngine.LATEXMK
    }

    override fun tearDown() {
        try {
            AcadusSettings.getInstance().state.latexEngine = savedEngine
            FileUtil.delete(scratch)
        } finally {
            super.tearDown()
        }
    }

    private val pdfWritten = "Output written on report.pdf (1 page, 20000 bytes).\nLatexmk: Error return from 'biber report'\n"
    private val lipoStderr = "usage: lipo <input_file> <command> [<options> ...]\nbiber: extracting arm64 binary with lipo failed (wstatus=256)\n"

    /** [respond] gets each latexmk command line and returns its (stdout, stderr, exit code). */
    private fun service(thinCopy: BiberThinCopy, respond: (GeneralCommandLine) -> Triple<String, String, Int>) =
        LaTeXCompilationService(project).apply {
            engineAvailable = { true }
            biberThinCopy = thinCopy
            processRunner = { cmd, _ ->
                runs += routedPath(cmd)
                File(workDir, "report.log").writeText("LaTeX Warning: Citation `smith2024' on page 1 undefined on input line 1.\n")
                val (out, err, exit) = respond(cmd)
                LaTeXCompilationService.RawCompileOutput(exit, out, err, 5)
            }
        }

    private fun thinCopy(osName: String = "Mac OS X") = BiberThinCopy(
        osName = osName,
        osArch = "aarch64",
        cacheRoot = File(scratch, "cache"),
        locateBiber = {
            File(scratch, "texbin/biber").apply {
                parentFile.mkdirs()
                if (!exists()) writeBytes(byteArrayOf(0xCA.toByte(), 0xFE.toByte(), 0xBA.toByte(), 0xBE.toByte()))
                setExecutable(true)
            }
        },
        run = { command ->
            if (command[0] == "/usr/bin/lipo") File(command.last()).writeText("thin")
            BiberThinCopy.ProcessOutput(0, "biber version: 2.21")
        }
    )

    private fun routedPath(cmd: GeneralCommandLine): String? = cmd.environment["PATH"]

    private fun compile(service: LaTeXCompilationService) = service.compile("report.tex", workDir.path, EmptyProgressIndicator())

    fun testALipoFailureIsWorkedAroundWithAThinBiber() {
        val result = compile(service(thinCopy()) { cmd ->
            if (routedPath(cmd) == null) Triple(pdfWritten, lipoStderr, 12)
            else Triple("Output written on report.pdf (1 page, 21000 bytes).\nLatexmk: All targets (report.pdf) are up-to-date\n", "", 0)
        })

        assertEquals(2, runs.size)
        assertNull(runs[0])
        val thinDir = runs[1]!!.substringBefore(File.pathSeparator)
        assertTrue(File(thinDir, "biber").canExecute())
        assertTrue(result.success)
        assertNull(result.bibliographyFailure)
    }

    fun testLaterCompilesUseTheThinBiberFromTheStart() {
        val copy = thinCopy()
        compile(service(copy) { cmd -> if (routedPath(cmd) == null) Triple(pdfWritten, lipoStderr, 12) else Triple("Output written on report.pdf\n", "", 0) })
        runs.clear()

        val result = compile(service(copy) { cmd -> if (routedPath(cmd) == null) Triple(pdfWritten, lipoStderr, 12) else Triple("Output written on report.pdf\n", "", 0) })
        assertEquals(1, runs.size)
        assertNotNull(runs[0])
        assertTrue(result.success)
    }

    fun testALipoFailureWithoutAWorkaroundIsAReadableCompileError() {
        // Unavailable workaround (here: not macOS), so the failure must surface, not pass as success.
        val result = compile(service(thinCopy(osName = "Linux")) { Triple(pdfWritten, lipoStderr, 12) })

        assertEquals(1, runs.size)
        assertFalse(result.success)
        assertTrue(result.pdfProduced)
        val message = result.errors.first().message
        assertTrue(message, message.startsWith("Biber could not start, so every citation in the PDF is undefined."))
        assertTrue(message, message.contains("lipo -extract_family"))
        assertTrue(message, message.contains("Acadus could not work around it"))
        assertEquals(message, LaTeXPdfSyncService.failureSummary(result))
    }

    fun testABibtexErrorIsACompileError() {
        val stdout = "Output written on report.pdf (1 page).\nCollected error summary (may duplicate other messages):\n  bibtex report: Bibtex errors: See file 'report.blg'\n"
        val result = compile(service(thinCopy()) {
            File(workDir, "report.blg").writeText("I couldn't open database file nosuch.bib\n(There was 1 error message)\n")
            Triple(stdout, "", 12)
        })

        assertEquals(1, runs.size)
        assertNull("bibtex failures never touch biber's PATH", runs[0])
        assertFalse(result.success)
        assertEquals("BibTeX failed, so citations in the PDF may be undefined: I couldn't open database file nosuch.bib", result.bibliographyFailure)
    }

    fun testAStaleBlgFromAnEarlierRunIsNotBlamed() {
        File(workDir, "report.blg").apply {
            writeText("I couldn't open database file old.bib\n")
            setLastModified(System.currentTimeMillis() - 60_000)
        }
        val stdout = "Output written on report.pdf (1 page).\nCollected error summary (may duplicate other messages):\n  bibtex report: Bibtex errors: See file 'report.blg'\n"
        val result = compile(service(thinCopy()) { Triple(stdout, "", 12) })
        assertEquals("BibTeX failed, so citations in the PDF may be undefined: Bibtex errors: See file 'report.blg'", result.bibliographyFailure)
    }

    fun testUnaffectedCompilesBehaveAsBefore() {
        // A TeX error with a PDF still counts as success, and nothing touches PATH or runs twice.
        val result = compile(service(thinCopy()) {
            Triple("! Undefined control sequence.\nl.3 \\foo\nOutput written on report.pdf (1 page).\n", "Latexmk: Errors, so I did not complete making targets\n", 12)
        })
        assertEquals(1, runs.size)
        assertNull(runs[0])
        assertTrue(result.success)
        assertNull(result.bibliographyFailure)
        assertEquals(listOf(LaTeXLogEntry.Severity.WARNING), result.logEntries.map { it.severity })
    }

    fun testOtherEnginesNeverUseTheWorkaround() {
        AcadusSettings.getInstance().state.latexEngine = LaTeXEngine.PDFLATEX
        val copy = thinCopy()
        copy.prepare(null) // a thin copy exists, but pdflatex never runs biber
        compile(service(copy) { Triple("Output written on report.pdf (1 page).\n", "", 0) })
        assertNull(runs.single())
    }
}
