package com.jetbrains.acadus.adapters.exp

import com.intellij.openapi.components.service
import com.intellij.openapi.progress.EmptyProgressIndicator
import com.jetbrains.acadus.settings.AcadusRunnerSettings
import com.jetbrains.acadus.settings.RunnerKind
import java.io.File

/** Runs that outlive the IDE: found again on project open, followed to their end, cancelled from the Runs tab. */
class RunMonitorServiceTest : FakeExpTestCase() {

    private val monitor get() = project.service<RunMonitorService>()

    private fun startRun(producer: String, scenario: String): String {
        fake.scenario(producer, scenario)
        val started = AcadusExpCli.run(fake.executable.path, baseDir, listOf("run", producer, "--detach"))
        assertTrue(started.failureMessage(), started.ok)
        return started.string("run_id")!!
    }

    fun testWithNoJobFilesNothingIsAskedOfAcadusExp() {
        assertFalse(monitor.hasJobFiles())

        assertEquals(emptyList<ExpRunSummary>(), monitor.resumeInFlight(startTasks = false))

        assertEquals(0, fake.calls().size)
    }

    fun testARunLeftInFlightIsFoundAgainOnProjectOpen() {
        val running = startRun("train", """{"states": ["running", "running", "finished"]}""")
        val queued = startRun("eval", """{"states": ["queued", "running", "finished"]}""")
        // A run that already ended has no job file and is not resumed.
        val ended = startRun("prep", """{"states": ["finished"]}""")
        assertTrue(monitor.hasJobFiles())

        val resumed = monitor.resumeInFlight(startTasks = false)

        assertEquals(setOf(running, queued), resumed.map { it.runId }.toSet())
        assertFalse(ended in resumed.map { it.runId })
        assertEquals(setOf("running", "queued"), resumed.map { it.state }.toSet())
        // One call, `runs --active`: acadus-exp's own list of what is in flight, which it finalizes first.
        val calls = fake.callsTo("runs")
        assertEquals(1, calls.size)
        assertTrue("--active" in calls.single())
        assertEquals(0, fake.callsTo("status").size)
    }

    fun testARunSomeoneIsAlreadyFollowingIsNotResumedTwice() {
        val id = startRun("train", """{"states": ["running", "finished"]}""")
        assertTrue(monitor.track(id))

        assertTrue(monitor.resumeInFlight(startTasks = false).isEmpty())
        assertFalse("tracking twice says so", monitor.track(id))

        monitor.untrack(id)
        assertEquals(listOf(id), monitor.resumeInFlight(startTasks = false).map { it.runId })
    }

    fun testNothingIsResumedWithTheBuiltInRunner() {
        startRun("train", """{"states": ["running", "finished"]}""")
        fake.calls() // the start above was a call; count from here
        val before = fake.calls().size
        AcadusRunnerSettings.getInstance(project).state.runner = RunnerKind.BUILT_IN

        assertTrue(monitor.resumeInFlight(startTasks = false).isEmpty())
        assertEquals(before, fake.calls().size)
    }

    fun testNothingIsResumedWhenAcadusExpIsMissing() {
        startRun("train", """{"states": ["running", "finished"]}""")
        AcadusRunnerSettings.getInstance(project).state.acadusExpExecutablePath = File(fake.dir, "gone").path

        assertTrue(monitor.resumeInFlight(startTasks = false).isEmpty())
    }

    fun testFollowingAResumedRunToItsEnd() {
        val id = startRun("train", """{"states": ["running", "running", "finished"], "stdout": "done\n"}""")

        val watched = monitor.followToEnd(id, EmptyProgressIndicator())!!

        assertEquals("finished", watched.summary!!.state)
        assertEquals("done\n", watched.stdout)
        assertFalse(monitor.hasActiveRecords())
        // The job file is gone once the run is final, so the next project open has nothing to resume.
        assertFalse(monitor.hasJobFiles())
    }

    fun testCancellingAResumedRunFromTheTaskView() {
        val id = startRun("train", """{"states": ["running"]}""")
        val indicator = EmptyProgressIndicator()
        Thread { Thread.sleep(200); indicator.cancel() }.start()

        val watched = monitor.followToEnd(id, indicator)!!

        assertEquals("cancelled", watched.summary!!.state)
        assertTrue(watched.cancelRequested)
        assertEquals(1, fake.callsTo("cancel").size)
    }

    fun testCancelFromTheRunsTabStopsARunAndIsSafeTwice() {
        val id = startRun("train", """{"states": ["running"]}""")
        assertTrue(monitor.hasActiveRecords())

        val first = monitor.cancel(id)
        val second = monitor.cancel(id)

        assertEquals("cancelled", first!!.state)
        assertEquals("cancelled", second!!.state)
        assertFalse(monitor.hasActiveRecords())
    }

    fun testRefreshStatusFinalizesARunThatEnded() {
        val id = startRun("train", """{"states": ["running", "finished"]}""")

        val summary = monitor.refresh(id)

        assertEquals("finished", summary!!.state)
        assertEquals(0, summary.exitCode)
    }

    fun testRefreshOfAnUnknownRunGivesNothing() {
        assertNull(monitor.refresh("nope-2026"))
    }

    fun testTheTabSeesSchedulerKeysItDoesNotKnow() {
        val id = startRun("train", """{"states": ["queued"], "slurm_state": "PENDING", "pending_reason": "Priority"}""")

        val summary = monitor.refresh(id)!!

        assertEquals("slurm state: PENDING, pending reason: Priority", summary.extraStatus)
    }

    fun testAnOlderAcadusExpWithoutRunsActiveIsAskedForStatusInstead() {
        val id = startRun("train", """{"states": ["running", "finished"]}""")
        fake.withoutRunsActive()

        val resumed = monitor.resumeInFlight(startTasks = false)

        assertEquals(listOf(id), resumed.map { it.runId })
        assertEquals(1, fake.callsTo("runs").size)
        // `status` with no run is the fallback.
        assertEquals(1, fake.callsTo("status").count { it.last() == "status" })
    }
}
