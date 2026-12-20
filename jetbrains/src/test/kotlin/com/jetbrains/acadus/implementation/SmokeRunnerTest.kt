package com.jetbrains.acadus.implementation

import com.intellij.openapi.progress.EmptyProgressIndicator
import com.jetbrains.acadus.adapters.exp.FakeAcadusExp
import com.jetbrains.acadus.adapters.exp.PollPolicy
import com.jetbrains.acadus.adapters.exp.RunWatcher
import com.jetbrains.acadus.model.Producer
import com.jetbrains.acadus.settings.AcadusRunnerDefaults
import com.jetbrains.acadus.settings.AcadusRunnerSettings
import com.jetbrains.acadus.settings.RunnerKind
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.File

/** The default smoke runner honours the runner setting, in the worktree, and reports what it cannot run. */
class SmokeRunnerTest : ImplementationTestCase() {

    private lateinit var exp: FakeAcadusExp
    private lateinit var savedRunner: AcadusRunnerSettings.State
    private lateinit var savedDefaults: AcadusRunnerDefaults.State
    private var savedPolicy = RunWatcher.defaultPolicy
    private val runner get() = RunnerSmokeRunner(project)
    private val producer = Producer(id = "probe", script = "scripts/probe.py", artifacts = emptyList())

    override fun setUp() {
        super.setUp()
        exp = FakeAcadusExp()
        savedRunner = AcadusRunnerSettings.getInstance(project).state.copy()
        savedDefaults = AcadusRunnerDefaults.getInstance().state.copy()
        savedPolicy = RunWatcher.defaultPolicy
        RunWatcher.defaultPolicy = PollPolicy(initialMs = 10, maxMs = 20, maxConsecutiveFailures = 3, cancelGraceMs = 2_000)
        AcadusRunnerSettings.getInstance(project).state.apply { runner = RunnerKind.ACADUS_EXP; acadusExpExecutablePath = exp.executable.path }
    }

    override fun tearDown() {
        try {
            RunWatcher.defaultPolicy = savedPolicy
            AcadusRunnerSettings.getInstance(project).loadState(savedRunner)
            AcadusRunnerDefaults.getInstance().loadState(savedDefaults)
            exp.cleanUp()
        } finally {
            super.tearDown()
        }
    }

    private fun worktree() = File(scratch, "wt").also { File(it, "scripts").mkdirs() }

    fun testAcadusExpRunsInTheWorktreeWithTheSmokeConfiguration() {
        exp.scenario("probe", """{"states": ["queued", "running", "finished"]}""")
        val wt = worktree()

        val result = runner.run(wt, producer, SmokeConfig("probe", "box", mapOf("n" to "5")), EmptyProgressIndicator())

        assertTrue(result.message, result.passed)
        assertEquals("probe-fake-001", result.runId)
        assertEquals("probe-fake-001", result.message)
        val args = exp.callsTo("run").single()
        assertEquals(wt.path, args[args.indexOf("--project") + 1])
        assertEquals("box", args[args.indexOf("--target") + 1])
        assertEquals("n=5", args[args.indexOf("--param") + 1])
    }

    fun testAFailedAcadusExpRunFailsTheCheckWithTheRunId() {
        exp.scenario("probe", """{"states": ["queued", "running", "failed"], "exit_code": 2, "stderr": "Traceback: boom\n"}""")
        val result = runner.run(worktree(), producer, SmokeConfig("probe"), EmptyProgressIndicator())
        assertFalse(result.passed)
        assertEquals("probe-fake-001", result.runId)
        assertTrue(result.message!!, "probe-fake-001" in result.message!! && "boom" in result.message!!)
    }

    fun testAMissingAcadusExpIsAFailureThatNamesIt() {
        AcadusRunnerSettings.getInstance(project).state.acadusExpExecutablePath = File(scratch, "nope/acadus-exp").path
        val result = runner.run(worktree(), producer, SmokeConfig("probe"), EmptyProgressIndicator())
        assertFalse(result.passed)
        assertTrue(result.message!!, "acadus-exp" in result.message!!)
    }

    fun testTheBuiltInRunnerRefusesParametersAndCommandProducersWithAReason() {
        AcadusRunnerSettings.getInstance(project).state.runner = RunnerKind.BUILT_IN
        val withParams = runner.run(worktree(), producer, SmokeConfig("probe", params = mapOf("n" to "5")), EmptyProgressIndicator())
        assertFalse(withParams.passed)
        assertTrue(withParams.message!!, "does not take parameters" in withParams.message!!)

        val command = Producer(id = "cmd", script = "", artifacts = emptyList(), run = buildJsonObject { put("kind", "command") })
        val cmd = runner.run(worktree(), command, SmokeConfig("cmd"), EmptyProgressIndicator())
        assertFalse(cmd.passed)
        assertTrue(cmd.message!!, "Python scripts only" in cmd.message!!)
        assertTrue(exp.calls().isEmpty())
    }

    fun testTheBuiltInRunnerRunsTheScriptInTheWorktree() {
        if (!pythonAvailable()) return
        AcadusRunnerSettings.getInstance(project).state.runner = RunnerKind.BUILT_IN
        val wt = worktree()
        File(wt, "scripts/probe.py").writeText("import os\nopen('ran-in.txt','w').write(os.environ['ACADUS_PROJECT_ROOT'])\n")
        val ok = runner.run(wt, producer.copy(interpreter = "python3".let { which(it) }), SmokeConfig("probe"), EmptyProgressIndicator())
        assertTrue(ok.message, ok.passed)
        assertEquals(wt.path, File(wt, "ran-in.txt").readText())

        File(wt, "scripts/probe.py").writeText("import sys\nsys.stderr.write('bad input\\n')\nsys.exit(3)\n")
        val bad = runner.run(wt, producer.copy(interpreter = which("python3")), SmokeConfig("probe"), EmptyProgressIndicator())
        assertFalse(bad.passed)
        assertTrue(bad.message!!, "bad input" in bad.message!!)
    }

    fun testTheBuiltInRunnerReportsAMissingScript() {
        AcadusRunnerSettings.getInstance(project).state.runner = RunnerKind.BUILT_IN
        if (!pythonAvailable()) return
        val r = runner.run(worktree(), producer.copy(interpreter = which("python3")), SmokeConfig("probe"), EmptyProgressIndicator())
        assertFalse(r.passed)
        assertTrue(r.message!!, "does not exist" in r.message!!)
    }

    private fun which(name: String): String =
        System.getenv("PATH").orEmpty().split(File.pathSeparator).map { File(it, name) }.firstOrNull { it.canExecute() }?.path ?: name

    private fun pythonAvailable() = File(which("python3")).canExecute()
}
