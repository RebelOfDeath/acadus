package com.jetbrains.acadus.adapters.exp

import com.intellij.openapi.components.service
import com.intellij.openapi.progress.EmptyProgressIndicator
import com.jetbrains.acadus.settings.AcadusRunnerSettings
import com.jetbrains.acadus.settings.RunnerKind
import java.io.File

/** The experiment commands as the plugin reads them, and the following of a running experiment. */
class ExperimentServiceTest : FakeExpTestCase() {

    private val service get() = project.service<ExperimentService>()

    fun testListReadsEveryFileAndKeepsTheProblemsOfAnInvalidOne() {
        fake.experiment("sweep", ExperimentFixtures.complete())
        fake.experiment("broken", ExperimentFixtures.invalid())

        val answer = service.list()

        assertTrue(answer.error, answer.ok)
        val byId = answer.value!!.associateBy { it.id }
        val sweep = byId.getValue("sweep")
        assertTrue(sweep.valid)
        assertEquals("train", sweep.producer)
        assertEquals("complete", sweep.state)
        assertEquals(4, sweep.counts!!.finished)
        assertEquals("${ExperimentFixtures.IDEA}@2", sweep.ideaText)
        val broken = byId.getValue("broken")
        assertFalse(broken.valid)
        assertEquals(listOf("'params.grid.depth[1]': parameter 'depth': 'x' is not a valid int"), broken.problems)
        assertNull(broken.state)
    }

    fun testListWithNoExperimentsIsEmptyNotAnError() {
        val answer = service.list()

        assertTrue(answer.ok)
        assertEquals(emptyList<ExperimentEntry>(), answer.value)
    }

    fun testStatusKeepsEveryRunAndItsSlurmFields() {
        fake.experiment("sweep", ExperimentFixtures.slurm())

        val s = service.status("sweep").value!!

        assertEquals("running", s.state)
        assertTrue(s.driverAlive)
        assertEquals(4242L, s.driverPid)
        assertEquals(1, s.counts.queued)
        assertEquals(1, s.counts.running)
        val queued = s.runs.single { it.state == "queued" }
        assertEquals("4711_1", queued.jobId)
        assertEquals("PENDING (Priority)", queued.schedulerText)
        assertEquals("RUNNING", s.runs.single { it.state == "running" }.schedulerText)
        assertEquals(10, s.budgetMaxRuns)
        assertEquals(2.5, s.budgetMaxHours)
        assertTrue(s.inProgress)
    }

    fun testStatusOfAnExperimentThatEndedWithFailures() {
        fake.experiment("sweep", ExperimentFixtures.incompleteWithFailures())

        val s = service.status("sweep").value!!

        assertEquals("incomplete", s.state)
        assertEquals("cancelled", s.stopped)
        assertEquals("1 failed, 1 cancelled", ExperimentFormat.problemText(s.counts))
        assertEquals("cancelled before it started", s.runs.last().error)
        assertEquals("pending", ExperimentRun.of(kotlinx.serialization.json.buildJsonObject { }).state)
        assertFalse(s.inProgress)
    }

    fun testAnUnknownExperimentFailsWithItsCodeAndTheNamesThatExist() {
        fake.experiment("sweep", ExperimentFixtures.complete())

        val answer = service.status("nope")

        assertFalse(answer.ok)
        assertEquals("experiment-not-found", answer.code)
        assertTrue(answer.error, "sweep" in answer.error!!)
    }

    fun testAnInvalidExperimentCannotRunAndTheProblemsAreInTheMessage() {
        fake.experiment("broken", ExperimentFixtures.invalid())

        val answer = service.dryRun("broken", null)

        assertEquals("invalid-experiment", answer.code)
        assertTrue(answer.error, "is not a valid int" in answer.error!!)
    }

    fun testCompareHasMeanStdAndNullStdForOneRun() {
        fake.experiment("sweep", ExperimentFixtures.complete())

        val c = service.compare("sweep").value!!

        assertEquals(listOf("acc"), c.metrics)
        val first = c.configurations[0].metrics.getValue("acc")
        assertEquals(2, first.n)
        assertEquals("0.615 ± 0.007071", ExperimentFormat.meanStd(first))
        val second = c.configurations[1].metrics.getValue("acc")
        assertNull(second.std)
        assertEquals("0.715", ExperimentFormat.meanStd(second))
        assertEquals(1, c.configurations[1].runs.failed)
        assertFalse(c.hasNoValues)
    }

    fun testCompareWithNoFinishedRunsHasNoValues() {
        fake.experiment("sweep", """{"producer": "train", "statuses": [], "compare": ${ExperimentFixtures.compareNothingFinished}}""")

        val c = service.compare("sweep").value!!

        assertTrue(c.hasNoValues)
        assertEquals("", ExperimentFormat.meanStd(c.configurations.single().metrics["acc"]))
    }

    fun testDryRunPassesTheTargetAndReadsThePlan() {
        fake.experiment("sweep", """{"producer": "train", "statuses": [], "dry_run": {"configurations": [{"index": 0}, {"index": 1}], "runs": [{"action": "run"}, {"action": "run"}, {"action": "skip"}, {"action": "deferred"}], "to_run": 2, "skipped": 1, "deferred": 1}}""")

        val plan = service.dryRun("sweep", "box").value!!

        assertEquals(2, plan.configurations)
        assertEquals(4, plan.runs)
        assertEquals(2, plan.toRun)
        assertEquals("4 runs in 2 configurations: 2 to start, 1 already finished at this commit, 1 beyond the budget of one start.", plan.summary())
        val call = fake.callsTo("experiment").single()
        assertTrue(call.toString(), call.containsAll(listOf("--target", "box", "--dry-run")))
    }

    fun testStartDetachesAndTheBackgroundTaskFollowsUntilTheExperimentIsOver() {
        fake.experiment("sweep", ExperimentFixtures.running())

        val started = service.start("sweep", "box")

        assertTrue(started.error, started.ok)
        assertEquals("running", started.value!!.state)
        val run = fake.callsTo("experiment").first()
        assertTrue(run.toString(), run.containsAll(listOf("run", "sweep", "--target", "box", "--detach")))
        // In unit tests a background task runs at once, so the follow-up has already seen the end.
        val polls = fake.callsTo("experiment").count { "status" in it }
        assertTrue("polled $polls times", polls >= 2)
        assertFalse(service.isFollowed("sweep"))
    }

    fun testFollowingReportsEachChangeAndStopsWhenTheDriverIsDone() {
        fake.experiment("sweep", ExperimentFixtures.running())

        val seen = mutableListOf<String>()
        val last = service.followToEnd("sweep", EmptyProgressIndicator()) { seen += it.state + ":" + it.counts.finished }

        assertEquals("complete", last!!.state)
        assertEquals(listOf("running:2", "complete:4"), seen)
    }

    fun testFollowingKeepsAskingThroughConnectionProblemsAndGivesUpOnOtherFailures() {
        fake.experiment("sweep", ExperimentFixtures.running())
        fake.statusFailures(5, "host-unreachable")

        val last = service.followToEnd("sweep", EmptyProgressIndicator())

        // maxConsecutiveFailures is 3 in tests: five connection failures in a row did not end the watch.
        assertEquals("complete", last!!.state)

        fake.statusFailures(5, "driver-failed")
        assertNull(service.followToEnd("sweep", EmptyProgressIndicator()))
    }

    fun testADriverLostExperimentEndsTheFollow() {
        fake.experiment("sweep", ExperimentFixtures.driverLost())

        val last = service.followToEnd("sweep", EmptyProgressIndicator())!!

        assertTrue(last.driverLost)
        assertEquals("incomplete", last.state)
        assertEquals(
            "incomplete: 1/4 runs ended, 1 in progress, the driver died; its runs may still be going, target local",
            com.jetbrains.acadus.ui.ExperimentsPanel.summaryLine(last, null, null).replace(", 1 in progress", ", 1 in progress")
        )
    }

    fun testCancelStopsTheExperiment() {
        fake.experiment("sweep", ExperimentFixtures.running())

        val r = service.cancel("sweep")

        assertEquals("cancelled", r.value!!.stopped)
        assertEquals("incomplete", r.value!!.state)
    }

    fun testAggregateWritesTheFile() {
        fake.experiment("sweep", ExperimentFixtures.complete())

        val r = service.aggregate("sweep")

        assertTrue(r.error, r.ok)
        assertEquals(2, r.value!!.configurations)
        assertTrue(File(baseDir, ".acadus/experiments/sweep/aggregate.json").isFile)
    }

    fun testAnExperimentLeftInFlightIsFoundAgainFromItsStateFile() {
        fake.experiment("sweep", ExperimentFixtures.running())
        fake.experiment("done", ExperimentFixtures.complete())
        File(baseDir, ".acadus/experiments").mkdirs()
        File(baseDir, ".acadus/experiments/sweep.state.json").writeText("""{"invocation": {"state": "running", "ended_at": null}, "items": [{"state": "running"}]}""")
        File(baseDir, ".acadus/experiments/done.state.json").writeText("""{"invocation": {"state": "done", "ended_at": "2026-10-31T12:05:00.000Z"}, "items": [{"state": "finished"}]}""")
        File(baseDir, ".acadus/experiments/odd.state.json").writeText("not json")

        assertEquals(listOf("sweep"), service.experimentsInFlight())
        assertEquals(listOf("sweep"), service.resumeInFlight(startTasks = false))
    }

    fun testNothingIsResumedWithTheBuiltInRunner() {
        File(baseDir, ".acadus/experiments").mkdirs()
        File(baseDir, ".acadus/experiments/sweep.state.json").writeText("""{"invocation": {"state": "running"}, "items": [{"state": "running"}]}""")
        AcadusRunnerSettings.getInstance(project).state.runner = RunnerKind.BUILT_IN

        assertEquals(emptyList<String>(), service.resumeInFlight(startTasks = false))
        assertEquals(0, fake.calls().size)
    }

    fun testAMissingAcadusExpIsReportedWithItsCode() {
        AcadusRunnerSettings.getInstance(project).state.acadusExpExecutablePath = File(fake.dir, "no-such-acadus-exp").path

        val answer = service.list()

        assertFalse(answer.ok)
        assertEquals("acadus-exp-missing", answer.code)
        assertTrue(answer.error, "acadus-exp" in answer.error!!)
    }
}
