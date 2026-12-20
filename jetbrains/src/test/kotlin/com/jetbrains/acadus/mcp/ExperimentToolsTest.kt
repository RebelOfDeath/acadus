package com.jetbrains.acadus.mcp

import com.jetbrains.acadus.adapters.exp.ExperimentFixtures
import com.jetbrains.acadus.adapters.exp.FakeExpTestCase
import com.jetbrains.acadus.adapters.kb.FakeAcadusKb
import com.jetbrains.acadus.settings.AcadusProjectSettings
import com.jetbrains.acadus.settings.AcadusRunnerSettings
import com.jetbrains.acadus.settings.AcadusSettings
import com.jetbrains.acadus.settings.RunnerKind
import java.io.File
import java.nio.file.Files

/** The experiment tools over the fake acadus-exp (and the fake acadus-kb for the result). */
class ExperimentToolsTest : FakeExpTestCase() {

    private lateinit var toolDir: File
    private var savedExecutable = ""

    override fun setUp() {
        super.setUp()
        toolDir = Files.createTempDirectory("acadus-exp-tools").toFile()
        savedExecutable = AcadusSettings.getInstance().state.acadusKbExecutablePath
        File(baseDir, ".acadus").mkdirs()
        fake.experiment("sweep", ExperimentFixtures.complete())
        fake.experiment("live", ExperimentFixtures.running())
        fake.experiment("broken", ExperimentFixtures.invalid())
        AcadusProjectSettings.getInstance(project).state.apply { knowledgeBaseExternalPath = ""; knowledgeBaseConnection = "folder"; knowledgeBaseCommand = ""; knowledgeBaseServerUrl = "" }
        File(baseDir, "literature").deleteRecursively()
    }

    override fun tearDown() {
        try {
            AcadusSettings.getInstance().state.acadusKbExecutablePath = savedExecutable
            toolDir.deleteRecursively()
            File(baseDir, "literature").deleteRecursively()
        } finally {
            super.tearDown()
        }
    }

    private fun assertToolError(fragment: String, block: () -> Unit) {
        try { block() } catch (e: AcadusToolException) {
            assertTrue("expected '$fragment' in '${e.message}'", e.message.orEmpty().contains(fragment)); return
        }
        fail("expected a tool error mentioning '$fragment'")
    }

    fun testListShowsStateCountsIdeaAndTheProblemsOfAnInvalidFile() {
        val list = ExperimentOps(project).list().experiments.associateBy { it.id }

        assertEquals(setOf("sweep", "live", "broken"), list.keys)
        val sweep = list.getValue("sweep")
        assertEquals("complete", sweep.state)
        assertEquals(4, sweep.finished)
        assertEquals(listOf("${ExperimentFixtures.IDEA}@2"), sweep.tests)
        assertEquals("running", list.getValue("live").state)
        assertFalse(list.getValue("broken").valid)
        assertTrue(list.getValue("broken").problems.single().contains("not a valid int"))
    }

    fun testStatusCarriesTheRunsAndTheSlurmFields() {
        fake.experiment("cluster", ExperimentFixtures.slurm())

        val s = ExperimentOps(project).status("cluster")

        assertEquals("running", s.state)
        assertTrue(s.driverAlive)
        assertEquals(1, s.queued)
        val queued = s.runs.single { it.state == "queued" }
        assertEquals("PENDING", queued.schedulerState)
        assertEquals("Priority", queued.schedulerDetail)
        assertEquals("4711_1", queued.jobId)
    }

    fun testCompareHasStatsAndNullStdForOneRun() {
        val c = ExperimentOps(project).compare("sweep")

        assertTrue(c.hasValues)
        val one = c.configurations[1]
        assertEquals(1, one.failed)
        assertNull(one.metrics.single().std)
        assertEquals(0.615, c.configurations[0].metrics.single().mean)
        assertEquals("depth=2, lr=0.1", c.configurations[0].params)
    }

    fun testCompareWithNothingFinishedHasNoValues() {
        fake.experiment("empty", """{"producer": "train", "statuses": [], "compare": ${ExperimentFixtures.compareNothingFinished}}""")

        assertFalse(ExperimentOps(project).compare("empty").hasValues)
    }

    fun testAnUnknownOrInvalidExperimentIsAToolErrorWithTheReason() {
        assertToolError("no experiment 'nope'") { ExperimentOps(project).status("nope") }
        assertToolError("is not a valid int") { ExperimentOps(project).runConfirmation("broken", null, false) }
        assertToolError("Pass the experiment id") { ExperimentOps(project).status("  ") }
    }

    fun testTheRunConfirmationShowsThePlanAndRunStartsTheDriver() {
        fake.experiment("sweep", """{"producer": "train", "statuses": [${ExperimentFixtures.completeStatus}], "dry_run": {"configurations": [{"index": 0}], "runs": [{"action": "run"}], "to_run": 1, "skipped": 0, "deferred": 0}}""")

        val text = ExperimentOps(project).runConfirmation("sweep", "box", true)
        val started = ExperimentOps(project).run("sweep", "box", false)

        assertTrue(text, "start experiment 'sweep' on target 'box'" in text && "every run again" in text && "1 runs in 1 configurations" in text)
        assertTrue(started.message!!, started.message!!.startsWith("Started the driver in the background"))
        val call = fake.callsTo("experiment").last { "--detach" in it }
        assertTrue(call.toString(), "--target" in call && "box" in call)
    }

    fun testCancelReportsTheStoppedState() {
        val s = ExperimentOps(project).cancel("live")

        assertEquals("cancelled", s.stopped)
        assertEquals("incomplete", s.state)
    }

    fun testTheToolsNeedAnAcadusProjectAndTheAcadusExpRunner() {
        AcadusRunnerSettings.getInstance(project).state.runner = RunnerKind.BUILT_IN
        assertToolError("acadus-exp runner") { ExperimentOps(project).list() }

        AcadusRunnerSettings.getInstance(project).state.runner = RunnerKind.ACADUS_EXP
        File(baseDir, ".acadus").deleteRecursively()
        assertToolError("not an Acadus project") { ExperimentOps(project).list() }
    }

    fun testAMissingAcadusExpIsAToolErrorThatSaysHowToInstallIt() {
        AcadusRunnerSettings.getInstance(project).state.acadusExpExecutablePath = File(fake.dir, "gone").path

        assertToolError("acadus-exp is not installed") { ExperimentOps(project).list() }
    }

    fun testRecordingAnExperimentResultNeedsTheKnowledgeBaseAndThenRecordsIt() {
        val ops = ExperimentOps(project)
        // An acadus-kb is installed (the fake) but the project has no knowledge base folder yet: refused before anything is exported.
        val kb = FakeAcadusKb(File(toolDir, "kb").also { it.mkdirs() }, "2.0.0")
        AcadusSettings.getInstance().state.acadusKbExecutablePath = kb.executable.path
        assertToolError("no knowledge base") { ops.record("sweep", "supports", "S", "", null) }
        assertEquals(0, fake.callsTo("experiment").size)

        File(baseDir, "literature").mkdirs()
        File(baseDir, "literature/acadus-kb.toml").writeText("[kb]\nname = \"t\"\n")

        val confirmation = ops.recordConfirmation("sweep", "supports", "Depth 4 wins.", "")
        val info = ops.record("sweep", "supports", "Depth 4 wins.", "", null)

        assertTrue(confirmation, "4 finished runs" in confirmation && "${ExperimentFixtures.IDEA}@2" in confirmation)
        assertTrue(info.message, info.success)
        assertEquals("result-fake-nk2cvj", info.resultId)
        assertTrue(info.next, info.next!!.contains("acadus_discuss_result") && info.next!!.contains("result-fake-nk2cvj"))
        assertEquals(2, info.runs)
        assertEquals(listOf(2), kb.runCounts())
    }
}
