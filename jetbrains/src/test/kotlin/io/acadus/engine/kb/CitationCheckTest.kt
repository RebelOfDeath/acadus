package io.acadus.engine.kb

import com.intellij.openapi.progress.EmptyProgressIndicator
import com.intellij.openapi.progress.ProcessCanceledException
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import io.acadus.adapters.kb.AcadusKbCli
import io.acadus.adapters.kb.FakeCiteKb
import io.acadus.settings.AcadusProjectSettings
import io.acadus.engine.latex.projectBibFiles
import io.acadus.settings.AcadusSettings
import java.io.File
import java.nio.file.Files
import kotlin.concurrent.thread

class CitationCheckTest : BasePlatformTestCase() {

    private lateinit var toolDir: File
    private lateinit var fake: FakeCiteKb
    private lateinit var base: File
    private lateinit var bib: File
    private var savedExecutable = ""

    override fun setUp() {
        super.setUp()
        toolDir = Files.createTempDirectory("acadus-cite-tool").toFile()
        fake = FakeCiteKb(toolDir)
        savedExecutable = AcadusSettings.getInstance().state.acadusKbExecutablePath
        AcadusSettings.getInstance().state.acadusKbExecutablePath = fake.executable.path
        base = File(project.basePath!!).also { it.mkdirs() }
        AcadusProjectSettings.getInstance(project).state.apply {
            knowledgeBaseExternalPath = ""
            knowledgeBaseConnection = "folder"
        }
        File(base, "literature").deleteRecursively()
        bib = File(base, "refs.bib").also { it.writeText("@article{smith2020study,\n  title={A study}\n}\n\n@article{lee2019wrong,\n  title={Wrong year}\n}\n") }
    }

    override fun tearDown() {
        try {
            AcadusSettings.getInstance().state.acadusKbExecutablePath = savedExecutable
            toolDir.deleteRecursively()
            bib.delete()
            File(base, "literature").deleteRecursively()
        } finally {
            super.tearDown()
        }
    }

    private val service get() = KnowledgeBaseService.getInstance(project)

    fun testACleanBibliographyIsAReportWithNoProblems() {
        val (file, report) = CitationCheck.run(project, bib)

        assertEquals(bib, file)
        assertTrue(report.clean)
        assertTrue(report.problems.isEmpty())
        assertEquals("success", report.status)
        assertEquals("All 1 entries checked: 1 verified, no problems.", report.summary())
        assertTrue(fake.checks().single(), fake.checks().single().contains("\"cite-check\", \"${bib.path}\", \"--json\""))
    }

    fun testProblemsComeBackAsAReportWithTheDifferingFieldsAndTheClosestMatch() {
        fake.mode("issues")

        val report = CitationCheck.run(project, bib).second

        assertFalse(report.clean)
        assertEquals("issues", report.status)
        assertEquals(listOf("lee2019wrong", "ghost2021"), report.problems.map { it.key })
        val mismatch = report.problems[0]
        assertEquals(listOf("year", "authors"), mismatch.differences.map { it.field })
        assertEquals("2018", mismatch.differences[0].bib)
        assertEquals("2019", mismatch.differences[0].found)
        assertEquals("Lee, A.", mismatch.differences[1].bib)
        assertTrue(mismatch.describe(), mismatch.describe().startsWith("lee2019wrong: year is 2018 in the bibliography, 2019 in the record"))
        val missing = report.problems[1]
        assertEquals("A ghostly paper (2020)", missing.closestTitle)
        assertTrue(missing.describe(), missing.describe().endsWith("Closest match: A ghostly paper (2020)."))
        assertTrue(report.summary(), report.summary().contains("1 with differences, 1 not found"))
        assertEquals(true, report.entries[0].inKb)
        assertEquals("smith2020study-abc123", report.entries[0].paperId)
    }

    fun testAUsageErrorSurfacesAcadusKbsMessage() {
        fake.mode("usage")

        val error = thrown<KnowledgeBaseException> { CitationCheck.run(project, bib) }

        assertTrue(error.message, error.message!!.contains("no such file"))
        assertFalse(error.message, error.message!!.contains("success"))
    }

    fun testOutputThatIsNoReportIsAnErrorNotACleanResult() {
        fake.mode("garbage")

        val error = thrown<KnowledgeBaseException> { CitationCheck.run(project, bib) }

        assertTrue(error.message, error.message!!.startsWith("Check Citations failed"))
    }

    fun testWithoutAcadusKbTheMessageNamesTheInstallCommand() {
        AcadusSettings.getInstance().state.acadusKbExecutablePath = File(toolDir, "missing").path

        val error = thrown<KnowledgeBaseException> { CitationCheck.run(project, bib) }

        assertTrue(error.message, error.message!!.contains(AcadusKbCli.INSTALL_COMMAND))
        assertTrue(fake.checks().isEmpty())
    }

    fun testAnAcadusKbWithoutCiteCheckIsReportedAsTooOld() {
        val old = FakeCiteKb(File(toolDir, "old").also { it.mkdirs() }, version = "2.0.0")
        AcadusSettings.getInstance().state.acadusKbExecutablePath = old.executable.path
        assertTrue(service.citeCheckProblem()!!, service.citeCheckProblem()!!.contains("has no cite-check command"))

        val noCommand = FakeCiteKb(File(toolDir, "nocmd").also { it.mkdirs() }, version = "3.0.0", citeCheck = false)
        AcadusSettings.getInstance().state.acadusKbExecutablePath = noCommand.executable.path
        assertTrue(service.citeCheckProblem()!!, service.citeCheckProblem()!!.contains("uv tool upgrade acadus-kb"))
        assertTrue(service.citeCheckProblem()!!, service.citeCheckProblem()!!.contains("needs acadus-kb 3.0.0 or later"))

        AcadusSettings.getInstance().state.acadusKbExecutablePath = fake.executable.path
        assertNull(service.citeCheckProblem())
    }

    fun testTheLocalKnowledgeBaseIsPassedAsKb() {
        File(base, "literature").mkdirs()
        File(base, "literature/acadus-kb.toml").writeText("[kb]\nname = \"T\"\n")

        CitationCheck.run(project, bib)

        val call = fake.checks().single()
        assertTrue(call, call.contains("\"--kb\", \"${service.root().path}\""))
    }

    fun testWithoutAKnowledgeBaseThereIsNoKbArgument() {
        CitationCheck.run(project, bib)

        assertFalse(fake.checks().single().contains("--kb"))
    }

    fun testOfflineAndOnlyAreForwarded() {
        CitationCheck.run(project, bib, offline = true, only = listOf("smith2020study", "lee2019wrong"))

        val call = fake.checks().single()
        assertTrue(call, call.endsWith("\"--json\", \"--offline\", \"--only\", \"smith2020study\", \"lee2019wrong\"]"))
    }

    fun testWithoutABibliographyTheMessageSaysHowToDeclareOne() {
        File(base, "references.bib").delete()
        val none = File(base, "refs.bib")
        none.delete()

        val error = thrown<KnowledgeBaseException> { CitationCheck.run(project) }

        assertEquals(CitationCheck.NO_BIBLIOGRAPHY, error.message)
    }

    /** A folder that is not set up for Acadus names no bibliography. */
    fun testWithoutADeclaredBibliographyTheProjectsOwnBibFileIsUsed() {
        File(base, "references.bib").delete()
        File(base, "refs.bib").delete()
        val own = myFixture.addFileToProject("sources/library.bib", "@article{a, title={A}}").virtualFile

        assertEquals(own.path, projectBibFiles(project).single().path)
        assertEquals(own.path, CitationCheck.bibliography(project)?.path)
    }

    fun testCancellingStopsTheProcess() {
        fake.mode("sleep")
        val indicator = EmptyProgressIndicator()
        var failure: Throwable? = null
        val runner = thread {
            try {
                CitationCheck.run(project, bib, indicator = indicator)
            } catch (e: Throwable) {
                failure = e
            }
        }
        val deadline = System.currentTimeMillis() + 20_000
        while (!fake.started() && System.currentTimeMillis() < deadline) Thread.sleep(50)
        assertTrue("the fake never started", fake.started())

        val before = System.currentTimeMillis()
        indicator.cancel()
        runner.join(20_000)

        assertFalse(runner.isAlive)
        assertTrue("cancelling took ${System.currentTimeMillis() - before} ms", System.currentTimeMillis() - before < 15_000)
        assertTrue(failure.toString(), failure is ProcessCanceledException)
    }

    fun testLineOfFindsTheEntryStart() {
        val text = "% comment\n@article{a,\n  title={A}\n}\n\n@Book { b-2 ,\n  title={B}\n}\n"

        assertEquals(2, CitationCheck.lineOf(text, "a"))
        assertEquals(6, CitationCheck.lineOf(text, "b-2"))
        assertNull(CitationCheck.lineOf(text, "c"))
    }
    private inline fun <reified T : Throwable> thrown(block: () -> Any?): T {
        try {
            block()
        } catch (e: Throwable) {
            if (e is T) return e
            throw e
        }
        throw AssertionError("expected ${T::class.java.simpleName}")
    }
}
