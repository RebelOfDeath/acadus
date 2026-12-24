package io.acadus.engine.kb

import com.intellij.openapi.components.service
import com.intellij.openapi.progress.EmptyProgressIndicator
import io.acadus.adapters.kb.FakeSubmitKb
import io.acadus.adapters.kb.SUBMIT_CHECK_FIXTURE
import io.acadus.adapters.kb.SubmissionReport
import io.acadus.engine.ProvenanceGraphService
import io.acadus.engine.rules.TextRuleTestCase
import io.acadus.mcp.AcadusToolException
import io.acadus.mcp.ManuscriptOps
import io.acadus.settings.AcadusSettings
import io.acadus.ui.SubmissionReportDialog
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.jsonObject
import java.io.File
import java.nio.file.Files

class SubmissionCheckTest : TextRuleTestCase() {

    private lateinit var toolDir: File
    private lateinit var kbFake: FakeSubmitKb
    private var savedExecutable = ""

    override fun setUp() {
        super.setUp()
        toolDir = Files.createTempDirectory("acadus-submit").toFile()
        use(FakeSubmitKb(toolDir))
    }

    private fun use(kb: FakeSubmitKb) {
        kbFake = kb
        if (savedExecutable.isEmpty()) savedExecutable = AcadusSettings.getInstance().state.acadusKbExecutablePath
        AcadusSettings.getInstance().state.acadusKbExecutablePath = kb.executable.path
    }

    override fun tearDown() {
        try {
            AcadusSettings.getInstance().state.acadusKbExecutablePath = savedExecutable
            toolDir.deleteRecursively()
        } finally {
            super.tearDown()
        }
    }

    /** The manuscript, in the IDE and on disk. */
    private fun manuscript(vararg lines: String): File {
        paper(*lines)
        write("paper/main.tex", lines.joinToString("\n", postfix = "\n"))
        return File(baseDir, "paper/main.tex")
    }

    private fun fixture() = Json.parseToJsonElement(SUBMIT_CHECK_FIXTURE.readText()).jsonObject

    fun testTheSharedReportParsesAndIsWrittenBackUnchanged() {
        val report = SubmissionReport.parse(fixture())!!

        assertEquals(listOf("wrong", "looks_wrong", "could_not_verify"), report.findings.map { it.label })
        assertEquals(listOf("page 1", "main.tex:7", "references.bib:1"), report.findings.map { it.place })
        assertEquals("3 findings for NeurIPS 2026: 1 wrong, 1 looks wrong, 1 could not be verified.", report.summary())
        assertEquals(fixture(), report.toJson())
        assertNull(SubmissionReport.parse(Json.parseToJsonElement("{\"status\": \"failure\"}").jsonObject))
    }

    fun testTheResultsOfTheProjectAreAddedToTheReport() {
        declareValues()
        val tex = manuscript("Intro.", "% acadus:holds a > c", "A is above C.")
        project.service<ProvenanceGraphService>().rebuild()

        val report = SubmissionCheck.run(project, "neurips-2026", tex, compile = false)

        val broken = report.findings.single { it.code == "rule-broken" }
        assertEquals("wrong", broken.label)
        assertEquals("paper/main.tex", broken.file)
        assertEquals(2, broken.line)
        assertEquals("% acadus:holds a > c", broken.evidence)
        assertEquals("https://neurips.cc/Conferences/2026/MainTrackHandbook", broken.ruleUrl)
        assertTrue(kbFake.runs().single(), "--venue=neurips-2026" in kbFake.runs().single())
    }

    fun testResultsWithoutARunAreOneFinding() {
        declareValues()
        val tex = manuscript("\\acadusvalue{a} and \\acadusvalue{b}.")
        project.service<ProvenanceGraphService>().rebuild()

        val report = SubmissionCheck.run(project, "neurips-2026", tex, compile = false)

        val stale = report.findings.single { it.code == "stale-result" }
        assertEquals("could_not_verify", stale.label)
        assertEquals("The paper shows 2 results, and no run of them is recorded: a, b.", stale.message)
    }

    fun testNumbersTypedByHandAreReportedAndTheFileIsLeftAlone() {
        declareValues()
        val tex = manuscript("C is 0.90 here.", "\\begin{tabular}{l}", "0.77 \\\\", "\\end{tabular}")
        project.service<ProvenanceGraphService>().rebuild()
        val before = tex.readText()

        val report = SubmissionCheck.run(project, "neurips-2026", tex, compile = false)

        val typed = report.findings.filter { it.code == "typed-number" || it.code == "untracked-numbers" }
        assertEquals(
            listOf(
                Triple("looks_wrong", 1, "0.90 is typed by hand and equals the value of c. A new run will not change it."),
                Triple("could_not_verify", 2, "A table has 1 decimal number that matches no tracked value: 0.77.")
            ),
            typed.map { Triple(it.label, it.line, it.message) }
        )
        assertEquals(before, tex.readText())
    }

    fun testFindingsAreMarkedUntilTheirLineChanges() {
        declareValues()
        val tex = manuscript("% acadus:holds a > c", "A is above C.")
        val report = SubmissionCheck.run(project, "neurips-2026", tex, compile = false)

        SubmissionFindings.getInstance(project).set(report)

        val marked = SubmissionFindings.getInstance(project).of(tex.path).single()
        assertEquals(1, marked.line)
        assertEquals("% acadus:holds a > c", marked.text)
    }

    fun testTheDialogEscapesWhatComesFromTheManuscript() {
        val report = SubmissionReport.parse(fixture())!!
        val evil = report.copy(findings = report.findings.map { it.copy(evidence = "<img src=x>") })

        val html = SubmissionReportDialog.html(evil)

        assertFalse(html, "<img" in html)
        assertTrue(html, "&lt;img src=x&gt;" in html)
        assertTrue(html, "<a href=\"finding:1\">main.tex:7</a>" in html)
        assertTrue(html, "<h3>Looks wrong</h3>" in html)
    }

    fun testVenuesAndTheGuess() {
        val tex = manuscript("Text.")

        val venues = KnowledgeBaseService.getInstance(project).submissionVenues(tex)

        assertEquals(listOf("neurips-2026", "icml-2027"), venues.venues.map { it.id })
        assertEquals("icml-2027", venues.guess)
        assertTrue(venues.venues.first().old)
    }

    fun testTheToolReturnsTheReport() {
        val tex = manuscript("Text.")

        val result = ManuscriptOps(project).submissionCheck("neurips-2026", "paper/main.tex", false, false, EmptyProgressIndicator())

        assertEquals("issues", result.status)
        assertEquals(3, (result.findings as JsonArray).size)
        assertTrue(tex.isFile)
    }

    fun testAnAcadusKbWithoutTheCommandIsNamedAndTheToolSaysSo() {
        toolDir.deleteRecursively()
        toolDir = Files.createTempDirectory("acadus-submit-old").toFile()
        use(FakeSubmitKb(toolDir, submitCheck = false))
        manuscript("Text.")

        val error = expectFailure<AcadusToolException> {
            ManuscriptOps(project).submissionCheck(null, "paper/main.tex", false, false, EmptyProgressIndicator())
        }

        assertEquals(
            "acadus-kb 3.2.0 has no submit-check command; Check Before Submission needs a newer acadus-kb. " +
                "Upgrade with `uv tool upgrade acadus-kb`.",
            error.message
        )
    }

    fun testAUsageErrorOfAcadusKbIsShown() {
        val tex = manuscript("Text.")

        val error = expectFailure<KnowledgeBaseException> { SubmissionCheck.run(project, "nope", tex, compile = false) }

        assertTrue(error.message, "no rules for the venue 'nope'" in error.message!!)
    }
}
