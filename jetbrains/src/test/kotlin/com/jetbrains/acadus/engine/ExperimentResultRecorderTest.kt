package com.jetbrains.acadus.engine

import com.jetbrains.acadus.adapters.exp.ExperimentFixtures
import com.jetbrains.acadus.adapters.exp.FakeExpTestCase
import com.jetbrains.acadus.adapters.kb.FakeAcadusKb
import com.jetbrains.acadus.settings.AcadusProjectSettings
import com.jetbrains.acadus.settings.AcadusSettings
import java.io.File
import java.nio.file.Files

/** Recording an experiment as one result, with the fallbacks for an older acadus-kb. */
class ExperimentResultRecorderTest : FakeExpTestCase() {

    private lateinit var toolDir: File
    private var savedExecutable = ""
    private val ideaAt = "${ExperimentFixtures.IDEA}@2"

    override fun setUp() {
        super.setUp()
        toolDir = Files.createTempDirectory("acadus-exp-result").toFile()
        savedExecutable = AcadusSettings.getInstance().state.acadusKbExecutablePath
        AcadusProjectSettings.getInstance(project).state.apply {
            knowledgeBaseExternalPath = ""; knowledgeBaseAgentsConnectedPath = ""; knowledgeBaseConnection = "folder"; knowledgeBaseCommand = ""; knowledgeBaseServerUrl = ""
        }
        File(baseDir, "literature").deleteRecursively()
        fake.experiment("sweep", ExperimentFixtures.complete())
    }

    override fun tearDown() {
        try {
            AcadusSettings.getInstance().state.acadusKbExecutablePath = savedExecutable
            AcadusProjectSettings.getInstance(project).state.knowledgeBaseConnection = "folder"
            toolDir.deleteRecursively()
            File(baseDir, "literature").deleteRecursively()
        } finally {
            super.tearDown()
        }
    }

    private fun withKb(bundle: Boolean = true, runExport2: Boolean = true, ideation: Boolean = true): FakeAcadusKb {
        val kb = FakeAcadusKb(File(toolDir, "kb-$bundle-$runExport2-$ideation").also { it.mkdirs() }, "2.0.0", ideation = ideation, runExport2 = runExport2, experimentBundle = bundle)
        AcadusSettings.getInstance().state.acadusKbExecutablePath = kb.executable.path
        File(baseDir, "literature").mkdirs()
        File(baseDir, "literature/acadus-kb.toml").writeText("[kb]\nname = \"t\"\n")
        return kb
    }

    private fun recorder() = ExperimentResultRecorder(project)

    private fun addCall(kb: FakeAcadusKb): List<String> = kb.calls().last().let { kotlinx.serialization.json.Json.parseToJsonElement(it) as kotlinx.serialization.json.JsonArray }
        .map { (it as kotlinx.serialization.json.JsonPrimitive).content }.dropWhile { it != "add" }.drop(1)

    fun testTheConfirmationNamesTheIdeaVersionAndTheNumberOfRuns() {
        val text = recorder().confirmationDetails("sweep", "supports", "Depth 4 wins.", "")

        assertTrue(text, "experiment 'sweep' (4 finished runs)" in text)
        assertTrue(text, "'supports' result testing $ideaAt" in text)
        assertTrue(text, "Depth 4 wins." in text)
        assertTrue(text, "status proposal" in text)
        assertTrue(recorder().confirmationDetails("sweep", "supports", "S", "idea-other-aaaaaa@3").contains("idea-other-aaaaaa@3"))
    }

    fun testTheConfirmationRefusesAnUnknownExperiment() {
        val e = expectFailure<ExperimentResultException> { recorder().confirmationDetails("nope", "supports", "S", "") }

        assertTrue(e.message, "nope" in e.message!!)
    }

    fun testRecordingExportsThenRunsThePrintedCommandWithEveryValueAsFlagEqualsValue() {
        val kb = withKb()

        val info = recorder().record("sweep", "Supports", " -0.3 on the error ", "", null)

        assertTrue(info.message, info.success)
        assertEquals("result-fake-nk2cvj", info.resultId)
        assertTrue(info.next, info.next!!.contains("acadus_discuss_result") && info.next!!.contains("result-fake-nk2cvj"))
        assertEquals(2, info.runs)
        assertTrue(info.experimentIncluded)
        assertEquals("acadus-run/2", info.exportFormat)
        assertEquals(listOf("acadus-run/2 with the experiment bundle"), info.attempts)
        assertEquals(".acadus/exports/sweep/bundle.json", info.bundlePath)
        val call = addCall(kb)
        assertEquals("--tests=$ideaAt", call[0])
        assertEquals("--outcome=supports", call[1])
        assertEquals("--statement=-0.3 on the error", call[2])
        assertTrue(call.toString(), call.count { it.startsWith("--run=") } == 2)
        assertTrue(call.last().startsWith("--experiment=") && call.last().endsWith("bundle.json"))
        assertEquals(listOf(2), kb.runCounts())
        assertEquals("-0.3 on the error", kb.lastStatement())
        val export = fake.callsTo("experiment").last()
        assertTrue(export.toString(), "--outcome=supports" in export && "--statement=-0.3 on the error" in export)
    }

    fun testTestsGivenByTheCallerReplaceTheOnesInTheExperimentFile() {
        val kb = withKb()

        recorder().record("sweep", "mixed", "S", "idea-other-aaaaaa@3", null)

        assertEquals("--tests=idea-other-aaaaaa@3", addCall(kb)[0])
    }

    fun testAnAcadusKbWithoutTheBundleOptionGetsTheResultWithoutTheExperimentBlock() {
        val kb = withKb(bundle = false)

        val info = recorder().record("sweep", "supports", "S", "", null)

        assertTrue(info.message, info.success)
        assertFalse(info.experimentIncluded)
        assertEquals("acadus-run/2", info.exportFormat)
        assertEquals(listOf("acadus-run/2 with the experiment bundle", "acadus-run/2 without the experiment bundle"), info.attempts)
        assertNull(info.bundlePath)
        // The first call was refused for its --experiment; the second has none and still cites both runs.
        assertEquals(2, kb.calls().size - kb.calls().count { "--version" in it || "--help" in it })
        assertTrue(addCall(kb).none { it.startsWith("--experiment") })
        assertEquals(listOf(2), kb.runCounts())
        val exports = fake.callsTo("experiment").filter { "export" in it }
        assertEquals(2, exports.size)
        assertTrue("--omit-experiment" in exports.last())
        assertFalse("--run-format" in exports.last())
    }

    fun testAnAcadusKbThatReadsOnlyVersionOneGetsTheOlderExportAndNoBundle() {
        val kb = withKb(bundle = false, runExport2 = false)

        val info = recorder().record("sweep", "supports", "S", "", null)

        assertTrue(info.message, info.success)
        assertFalse(info.experimentIncluded)
        assertEquals("acadus-run/1", info.exportFormat)
        assertEquals(
            listOf("acadus-run/2 with the experiment bundle", "acadus-run/2 without the experiment bundle", "acadus-run/1 without the experiment bundle"),
            info.attempts
        )
        assertEquals("acadus-run/1", kb.exportFormats().last())
        val last = fake.callsTo("experiment").last()
        assertTrue(last.toString(), "--omit-experiment" in last && "--run-format" in last && "acadus-run/1" in last)
    }

    fun testAnAcadusKbThatKnowsTheBundleButNotVersionTwoFallsBackToVersionOne() {
        val kb = withKb(bundle = true, runExport2 = false)

        val info = recorder().record("sweep", "supports", "S", "", null)

        assertTrue(info.message, info.success)
        assertEquals(listOf("acadus-run/2 with the experiment bundle", "acadus-run/1 without the experiment bundle"), info.attempts)
        assertEquals("acadus-run/1", kb.exportFormats().last())
    }

    fun testAnotherRefusalIsReportedAtOnceWithoutRetrying() {
        withKb()

        val info = recorder().record("sweep", "supports", "FAIL this", "", null)

        assertFalse(info.success)
        assertTrue(info.supported)
        assertEquals(1, info.attempts.size)
        assertTrue(info.message, "did not pass" in info.message)
    }

    fun testArgumentsAreCheckedBeforeAnythingRuns() {
        withKb()

        assertTrue("Unknown outcome" in expectFailure<ExperimentResultException> { recorder().record("sweep", "great", "S", "", null) }.message!!)
        assertTrue("statement" in expectFailure<ExperimentResultException> { recorder().record("sweep", "supports", "  ", "", null) }.message!!)
        assertTrue("tests" in expectFailure<ExperimentResultException> { recorder().record("sweep", "supports", "S", "idea-x", null) }.message!!)
        assertEquals(0, fake.callsTo("experiment").size)
    }

    fun testAnExperimentThatCannotBeExportedIsRefusedWithAcadusExpsReason() {
        withKb()
        fake.experiment("sweep", """{"producer": "train", "statuses": [${ExperimentFixtures.completeStatus}], "export_failure": {"reason": "experiment 'sweep' has 2 planned runs that did not finish", "code": "experiment-incomplete"}}""")

        val e = expectFailure<ExperimentResultException> { recorder().record("sweep", "supports", "S", "", null) }

        assertTrue(e.message, "did not finish" in e.message!!)
    }

    fun testAKnowledgeBaseThatCannotTakeResultsIsReportedAsUnsupported() {
        withKb(ideation = false)

        val info = recorder().record("sweep", "supports", "S", "", null)

        assertFalse(info.success)
        assertFalse(info.supported)
        assertTrue(info.message, "ideation" in info.message)
        assertEquals(0, fake.callsTo("experiment").size)
    }

    fun testAnotherConnectionThanAFolderIsUnsupported() {
        withKb()
        AcadusProjectSettings.getInstance(project).state.knowledgeBaseConnection = "command"

        val info = recorder().record("sweep", "supports", "S", "", null)

        assertFalse(info.supported)
    }

    fun testThePrintedCommandIsReadFlagByFlag() {
        val argv = listOf("acadus-kb", "ideation", "result", "add", "--tests", "$ideaAt", "--outcome", "supports", "--statement", "-1 point", "--run", "/a.json", "--run=/b.json", "--allow-failed-runs", "--experiment", "/bundle.json")

        assertEquals(
            listOf("--tests=$ideaAt", "--outcome=supports", "--statement=-1 point", "--run=/a.json", "--run=/b.json", "--allow-failed-runs", "--experiment=/bundle.json"),
            ExperimentResultRecorder.addArguments(argv, "", "")
        )
        assertEquals(listOf("--outcome=x", "--tests=idea-x-aaaaaa@1"), ExperimentResultRecorder.addArguments(listOf("acadus-kb", "ideation", "result", "add", "--outcome", "x"), "idea-x-aaaaaa@1", ""))
        assertNull(ExperimentResultRecorder.addArguments(listOf("acadus-kb", "search", "add"), "", ""))
    }
}
