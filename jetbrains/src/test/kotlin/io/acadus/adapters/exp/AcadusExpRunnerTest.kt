package io.acadus.adapters.exp

import com.intellij.openapi.components.service
import com.intellij.openapi.progress.EmptyProgressIndicator
import io.acadus.adapters.ExecutionService
import io.acadus.adapters.RunRequest
import io.acadus.model.ExecutionResult
import io.acadus.model.Producer
import io.acadus.model.RunRecords
import io.acadus.settings.AcadusRunnerSettings
import io.acadus.settings.AcadusWorkspaceSettings
import io.acadus.settings.RunnerKind
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.File

/** Runs producers through a scripted acadus-exp: states, logs, cancel, failure codes, and a tool that is missing or broken. */
class AcadusExpRunnerTest : FakeExpTestCase() {

    private val producer = Producer(id = "train", script = "scripts/train.py", artifacts = emptyList())

    private fun runProducer(request: RunRequest = RunRequest(producer), indicator: com.intellij.openapi.progress.ProgressIndicator = EmptyProgressIndicator()) =
        AcadusExpRunner(project).run(request, indicator)

    fun testFinishedRunIsASuccessAndKeepsItsLogs() {
        fake.scenario("train", """{"states": ["queued", "running", "finished"], "stdout": "epoch 1\nepoch 2\n", "stderr": "warn\n"}""")

        val result = runProducer()

        assertTrue(result.stderr, result.succeeded)
        assertEquals(0, result.exitCode)
        assertEquals("epoch 1\nepoch 2\n", result.stdout)
        assertEquals("warn\n", result.stderr)
        assertEquals(RunnerKind.ACADUS_EXP, result.runner)
        assertEquals("finished", result.state)
        assertEquals("train-fake-001", result.runId)
        assertEquals(File(runsDir, "train-fake-001.out").absolutePath, result.stdoutFilePath)
        assertEquals(File(runsDir, "train-fake-001.err").absolutePath, result.stderrFilePath)
        // The record acadus-exp wrote is one the plugin reads.
        val record = RunRecords.parse(File(runsDir, "train-fake-001.json").readText())
        assertEquals("acadus-exp", record.runner)
        assertEquals(listOf("queued", "running", "finished"), record.stateHistory.map { it.state })
    }

    fun testTheRunIsStartedDetachedAndPolledUntilItEnds() {
        fake.scenario("train", """{"states": ["queued", "running", "running", "finished"]}""")

        runProducer()

        val args = fake.callsTo("run").single()
        assertEquals(listOf("run", "train", "--detach"), args.subList(args.indexOf("run"), args.indexOf("run") + 3))
        assertEquals(baseDir.path, args[args.indexOf("--project") + 1])
        assertEquals("-q", args.first())
        // queued at the start, then three status calls: running, running, finished.
        assertEquals(3, fake.callsTo("status").size)
    }

    fun testTargetParamsAndSeedReachTheCommandLine() {
        runProducer(RunRequest(producer, target = "box", params = mapOf("lr" to "0.5", "epochs" to "3"), seed = 7))

        val args = fake.callsTo("run").single()
        assertEquals("box", args[args.indexOf("--target") + 1])
        assertEquals(listOf("epochs=3", "lr=0.5"), args.withIndex().filter { it.value == "--param" }.map { args[it.index + 1] })
        assertEquals("7", args[args.indexOf("--seed") + 1])
    }

    fun testNoTargetMeansNoTargetFlagSoAcadusExpDecides() {
        runProducer()
        assertFalse("--target" in fake.callsTo("run").single())
    }

    fun testFailedRunKeepsItsExitCodeAndStderr() {
        fake.scenario("train", """{"states": ["running", "failed"], "exit_code": 3, "stderr": "Traceback: boom\n"}""")

        val result = runProducer()

        assertFalse(result.succeeded)
        assertEquals(3, result.exitCode)
        assertEquals("failed", result.state)
        assertEquals("Traceback: boom\n", result.stderr)
        assertFalse(result.cancelled)
    }

    fun testFailedRunWithoutAnExitCodeIsStillAFailure() {
        fake.scenario("train", """{"states": ["failed"], "exit_code": 0, "timed_out": true}""")

        val result = runProducer()

        assertFalse(result.succeeded)
        assertTrue(result.timedOut)
        assertEquals(1, result.exitCode)
    }

    fun testCancelledRunIsReportedCancelled() {
        fake.scenario("train", """{"states": ["running", "cancelled"]}""")

        val result = runProducer()

        assertTrue(result.cancelled)
        assertFalse(result.succeeded)
        assertEquals("cancelled", result.state)
    }

    fun testLostRunIsAFailureThatSaysSo() {
        fake.scenario("train", """{"states": ["running", "lost"]}""")

        val result = runProducer()

        assertFalse(result.succeeded)
        assertEquals("lost", result.state)
        assertEquals("lost", result.failureCode)
        assertTrue(result.stderr, result.stderr.contains("is lost"))
    }

    fun testCancellingTheIndicatorSendsCancelAndReportsCancelled() {
        // A run that never ends on its own.
        fake.scenario("train", """{"states": ["running"]}""")
        val indicator = EmptyProgressIndicator()
        Thread { Thread.sleep(400); indicator.cancel() }.start()

        val result = runProducer(indicator = indicator)

        assertTrue(result.cancelled)
        assertEquals(1, fake.callsTo("cancel").size)
        assertEquals("train-fake-001", fake.callsTo("cancel").single().last())
        val record = RunRecords.parse(File(runsDir, "train-fake-001.json").readText())
        assertEquals("cancelled", record.state)
    }

    fun testRunFailureBeforeAnyRunCarriesTheCode() {
        fake.runFailure("no target named 'nope'", "unknown-target")

        val result = runProducer(RunRequest(producer, target = "nope"))

        assertFalse(result.succeeded)
        assertNull(result.runId)
        assertEquals("unknown-target", result.failureCode)
        assertTrue(result.stderr, result.stderr.contains("no target named 'nope'"))
        assertTrue(result.stderr.contains("unknown-target"))
        assertEquals(0, fake.callsTo("status").size)
    }

    // The reasons are the ones acadus-exp 0.2.0 prints for a manifest with the kinds and fields of 3.0.0.
    private val upgrade = "This needs acadus-exp 3.0.0 or later. Upgrade with uv tool upgrade acadus-exp."

    fun testAManifestProblemOfAnOlderAcadusExpForANewKindSaysWhichVersionIsNeeded() {
        val reason = "producer 'fit' is declared but unusable: 'run' in producer 'fit' has unknown kind 'r' (expected one of python, command)"
        fake.runFailure(reason, "invalid-producer")

        val result = runProducer()

        assertFalse(result.succeeded)
        assertEquals("invalid-producer", result.failureCode)
        assertEquals("$reason. $upgrade (invalid-producer)", result.stderr)
    }

    fun testAManifestProblemOfAnOlderAcadusExpForABuildOrToolchainFieldSaysWhichVersionIsNeeded() {
        for (field in listOf("build", "toolchain")) {
            val reason = "producer 'cmd' is declared but unusable: 'run' in producer 'cmd' has unknown field '$field' for kind 'command'"
            fake.runFailure(reason, "invalid-producer")

            val result = runProducer()

            assertEquals("$reason. $upgrade (invalid-producer)", result.stderr)
        }
    }

    fun testOtherManifestProblemsGetNoUpgradeSentence() {
        val reason = "producer 'fit' is declared but unusable: 'run' in producer 'fit' has unknown field 'sript' for kind 'python' (did you mean 'script'?)"
        fake.runFailure(reason, "invalid-producer")

        assertEquals("$reason (invalid-producer)", runProducer().stderr)
    }

    fun testNonZeroExitWithAFailureLineIsReportedWithItsReason() {
        fake.mode("exit1-with-line")

        val result = runProducer()

        assertFalse(result.succeeded)
        assertEquals("no-manifest", result.failureCode)
        assertTrue(result.stderr.contains("the project has no manifest"))
    }

    fun testMalformedJsonIsAFailureAndNotACrash() {
        fake.mode("malformed")

        val result = runProducer()

        assertFalse(result.succeeded)
        assertEquals("no-answer", result.failureCode)
        assertNotNull(result.stderr)
    }

    fun testAnExecutableThatPrintsNothingIsAFailure() {
        fake.mode("no-output")
        val result = runProducer()
        assertFalse(result.succeeded)
        assertEquals("no-answer", result.failureCode)
        assertTrue(result.stderr, result.stderr.contains("no JSON"))
    }

    fun testALostConnectionDuringPollingStopsTheWatchAndLeavesTheRun() {
        // `run` works, then every poll gets text that is not JSON.
        fake.scenario("train", """{"states": ["running", "finished"]}""")
        val started = AcadusExpCli.run(fake.executable.path, baseDir, listOf("run", "train", "--detach"))
        assertTrue(started.ok)
        val runId = started.string("run_id")!!
        fake.mode("malformed")

        val watched = RunWatcher(fake.executable.path, baseDir).await(runId, EmptyProgressIndicator())

        assertNotNull(watched.lostContact)
        assertNull(watched.summary?.takeIf { it.isSettled })
        val result = AcadusExpRunner.toResult(baseDir, watched, 5)
        assertFalse(result.succeeded)
        // The run itself was not touched: no cancel was sent.
        assertEquals(0, fake.callsTo("cancel").size)
    }

    fun testExecutionServiceUsesAcadusExpByDefaultAndTheTargetLastChosen() {
        AcadusWorkspaceSettings.getInstance(project).rememberTarget("train", "box")

        val result = project.service<ExecutionService>().runScript(producer, EmptyProgressIndicator())

        assertTrue(result.stderr, result.succeeded)
        assertEquals(RunnerKind.ACADUS_EXP, result.runner)
        val args = fake.callsTo("run").single()
        assertEquals("box", args[args.indexOf("--target") + 1])
    }

    fun testTheExecutionTimeoutIsPassedForALocalTargetOnly() {
        fake.targets(FakeAcadusExp.THREE_TARGETS)

        runProducer(RunRequest(producer, target = "laptop"))
        runProducer(RunRequest(producer, target = "box"))

        val runs = fake.callsTo("run")
        assertEquals(2, runs.size)
        assertTrue("--timeout" in runs[0])
        assertFalse("--timeout" in runs[1])
    }

    fun testTheBuiltInRunnerRefusesACommandProducerAndSaysWhy() {
        AcadusRunnerSettings.getInstance(project).state.runner = RunnerKind.BUILT_IN
        val command = Producer(
            id = "prep", script = "", artifacts = emptyList(),
            run = JsonObject(mapOf("kind" to JsonPrimitive("command"), "argv" to JsonArray(listOf(JsonPrimitive("make"), JsonPrimitive("data")))))
        )

        val result = project.service<ExecutionService>().runScript(command, EmptyProgressIndicator())

        assertFalse(result.succeeded)
        assertEquals("not-supported", result.failureCode)
        assertTrue(result.stderr, result.stderr.contains("acadus-exp"))
        assertEquals(0, fake.calls().size)
        assertEquals(0, runsDir.listFiles()?.size ?: 0)
    }

    fun testTheBuiltInRunnerRefusesParameters() {
        AcadusRunnerSettings.getInstance(project).state.runner = RunnerKind.BUILT_IN

        val result = project.service<ExecutionService>().runProducer(RunRequest(producer, params = mapOf("lr" to "1")), EmptyProgressIndicator())

        assertFalse(result.succeeded)
        assertEquals("not-supported", result.failureCode)
        assertEquals(0, fake.calls().size)
    }

    fun testASettledSummaryAtStartIsNotPolled() {
        // `run` already returned a final state (a submit that failed straight away).
        fake.scenario("train", """{"states": ["failed"], "exit_code": 127, "stderr": "no such file\n"}""")

        val result = runProducer()

        assertEquals(127, result.exitCode)
        assertEquals("no such file\n", result.stderr)
        assertEquals(0, fake.callsTo("status").size)
    }

    fun testPropagationWorksOnWhatAnAcadusExpRunLeavesBehind() {
        myFixture.addFileToProject(".acadus/manifest.yaml", """
            version: 2
            producers:
              - id: train
                run: {kind: python, script: scripts/train.py}
                inputs: [data/raw.csv]
                artifacts:
                  - {id: acc, kind: value, path: results/metrics.json, selector: "$.accuracy"}
        """.trimIndent())
        myFixture.addFileToProject("scripts/train.py", "print('train')")
        myFixture.addFileToProject("data/raw.csv", "x\n1")
        myFixture.addFileToProject("results/metrics.json", """{"accuracy": 0.9}""")
        val graph = project.service<io.acadus.engine.ProvenanceGraphService>()
        graph.rebuild()
        fake.scenario("train", """{"states": ["running", "finished"], "stdout": "ok\n"}""")

        val result = project.service<io.acadus.engine.PropagationService>()
            .regenerateProducer("train", EmptyProgressIndicator(), target = "laptop", params = mapOf("lr" to "0.5"))

        assertTrue(result.executed.stderr, result.executed.succeeded)
        assertEquals(RunnerKind.ACADUS_EXP, result.executed.runner)
        assertEquals(listOf("acc"), result.updatedArtifacts.map { it.artifactId })
        // The fingerprint is the plugin's own, taken from the files as they are after the run.
        val fingerprint = graph.graph().fingerprints.getValue("train")
        assertEquals(io.acadus.engine.FingerprintService.VERSION, fingerprint.fingerprintVersion)
        val producer = graph.graph().producers.single()
        assertEquals(fingerprint.inputsHash, io.acadus.engine.FingerprintService(project).inputsHash(producer))
        assertEquals("laptop", fake.callsTo("run").single().let { it[it.indexOf("--target") + 1] })
        assertTrue(project.service<io.acadus.engine.StalenessDetector>().allStale().isEmpty())
    }

    fun testAConnectionProblemWhileWatchingDoesNotFailTheRunAndPollingGoesOn() {
        // The host is unreachable for five polls, and the job keeps running; the run is not marked failed and nobody gives up.
        fake.scenario("train", """{"states": ["running", "finished"], "stdout": "done\n"}""")
        fake.statusFailures(5, "host-unreachable")

        val result = runProducer()

        assertTrue(result.stderr, result.succeeded)
        assertEquals("finished", result.state)
        // Five failed polls (more than the policy's three consecutive failures) and the one that answered.
        assertTrue(fake.callsTo("status").size >= 6)
        assertEquals(0, fake.callsTo("cancel").size)
    }

    fun testEveryConnectionCodeKeepsTheWatchGoing() {
        for (code in listOf("host-unreachable", "auth-failed", "host-key")) {
            runsDir.deleteRecursively()
            File(baseDir, ".acadus/jobs").deleteRecursively()
            fake.scenario("train", """{"states": ["running", "finished"]}""")
            fake.statusFailures(4, code)
            assertTrue(code, runProducer().succeeded)
        }
    }

    fun testTheNoticeSaysTheJobIsStillRunningAndClearsWhenTheHostAnswers() {
        fake.scenario("train", """{"states": ["running", "finished"]}""")
        val started = AcadusExpCli.run(fake.executable.path, baseDir, listOf("run", "train", "--detach"))
        fake.statusFailures(2, "auth-failed")
        val notices = mutableListOf<String?>()

        val watched = RunWatcher(fake.executable.path, baseDir).await(started.string("run_id")!!, EmptyProgressIndicator(), onNotice = { notices += it })

        assertEquals("finished", watched.summary!!.state)
        assertTrue(notices.toString(), notices.first()!!.contains("auth-failed") && notices.first()!!.contains("still running"))
        assertNull("cleared once the host answers", notices.last())
    }

    fun testCancellingDuringAConnectionProblemStopsWaitingAfterTheGracePeriod() {
        fake.scenario("train", """{"states": ["running"]}""")
        val started = AcadusExpCli.run(fake.executable.path, baseDir, listOf("run", "train", "--detach"))
        fake.statusFailures(1000, "host-unreachable")
        val indicator = EmptyProgressIndicator()
        indicator.cancel()

        val watched = RunWatcher(fake.executable.path, baseDir, PollPolicy(initialMs = 10, maxMs = 20, connectionMaxMs = 20, cancelGraceMs = 300))
            .await(started.string("run_id")!!, indicator)

        assertTrue(watched.cancelRequested)
        assertTrue(watched.lostContact!!, watched.lostContact!!.contains("host-unreachable"))
    }
}
