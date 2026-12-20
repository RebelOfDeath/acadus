package com.jetbrains.acadus.adapters.exp

import com.intellij.openapi.components.service
import com.intellij.openapi.progress.EmptyProgressIndicator
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.adapters.GitHead
import com.jetbrains.acadus.adapters.RunRequest
import com.jetbrains.acadus.engine.ArtifactManifestParser
import com.jetbrains.acadus.engine.runformat.DiskTree
import com.jetbrains.acadus.engine.runformat.InputsHash
import com.jetbrains.acadus.engine.runformat.OutputHash
import com.jetbrains.acadus.model.RunRecords
import com.jetbrains.acadus.model.RunState
import com.jetbrains.acadus.settings.AcadusRunnerSettings
import com.jetbrains.acadus.settings.RunnerKind
import java.io.File

/**
 * Opt-in (`./gradlew expIntegrationTest`, excluded from `check` by its class name): runs the real
 * acadus-exp on a tiny git project and checks what the plugin depends on. Skips without an
 * acadus-exp: ACADUS_EXP_EXECUTABLE, the checkout's .venv, or PATH and ~/.local/bin.
 */
class RealRunnerExpIntegrationTest : BasePlatformTestCase() {

    private val baseDir get() = File(project.basePath!!)
    private var executable: String? = null
    private lateinit var saved: AcadusRunnerSettings.State
    private val created = listOf("scripts", "data", "out", ".acadus", ".git")

    private fun findExecutable(): String? {
        System.getenv("ACADUS_EXP_EXECUTABLE")?.takeIf { File(it).canExecute() }?.let { return it }
        val home = System.getProperty("user.home")
        File(home, "Desktop/JetBrains/acadus/acadus-exp/.venv/bin/acadus-exp").takeIf { it.canExecute() }?.let { return it.path }
        return AcadusExpCli.detect(null).firstOrNull()?.path
    }

    override fun setUp() {
        super.setUp()
        saved = AcadusRunnerSettings.getInstance(project).state.copy()
        executable = findExecutable()
        baseDir.mkdirs()
        created.forEach { File(baseDir, it).deleteRecursively() }
        if (executable != null) {
            AcadusRunnerSettings.getInstance(project).state.apply { runner = RunnerKind.ACADUS_EXP; acadusExpExecutablePath = executable!! }
        }
    }

    override fun tearDown() {
        try {
            AcadusRunnerSettings.getInstance(project).loadState(saved)
            created.forEach { File(baseDir, it).deleteRecursively() }
        } finally {
            super.tearDown()
        }
    }

    private fun write(path: String, text: String) = File(baseDir, path).also { it.parentFile.mkdirs() }.writeText(text)

    private fun git(vararg args: String) {
        val p = ProcessBuilder(listOf("git") + args).directory(baseDir).redirectErrorStream(true).also {
            it.environment().apply {
                put("GIT_AUTHOR_NAME", "a"); put("GIT_AUTHOR_EMAIL", "a@x"); put("GIT_COMMITTER_NAME", "a"); put("GIT_COMMITTER_EMAIL", "a@x")
            }
        }.start()
        val out = p.inputStream.bufferedReader().readText()
        assertEquals("git ${args.toList()}: $out", 0, p.waitFor())
    }

    private val manifest = """
        version: 2
        producers:
          - id: train
            run: {kind: python, script: scripts/train.py}
            inputs: [data/in.csv]
            params:
              lr: {default: 0.1}
            artifacts:
              - {id: acc, kind: value, path: out/m.json, selector: "${'$'}.acc", format: ".2%"}
              - {id: fig, kind: figure, path: out/fig.txt}
          - id: shellp
            run: {kind: command, shell: "mkdir -p out && echo from-shell > out/shell.txt"}
            artifacts:
              - {id: sh, kind: figure, path: out/shell.txt}
          - id: slow
            run: {kind: python, script: scripts/slow.py}
            artifacts:
              - {id: never, kind: figure, path: out/never.txt}
    """.trimIndent()

    private fun setUpProject() {
        write(".acadus/manifest.yaml", manifest)
        write("data/in.csv", "a\n1\n")
        write("scripts/train.py", """
            import json, os, sys
            print("lr", os.environ["ACADUS_PARAM_LR"], sys.argv[1:])
            print("warn", file=sys.stderr)
            os.makedirs("out", exist_ok=True)
            json.dump({"acc": 0.9123}, open("out/m.json", "w"))
            open("out/fig.txt", "w").write("figure for " + os.environ["ACADUS_PARAM_LR"])
        """.trimIndent())
        write("scripts/slow.py", "import time\ntime.sleep(60)\n")
        write(".gitignore", ".acadus/\nout/\n")
        git("init", "-q", "-b", "main")
        git("add", "-A")
        git("commit", "-q", "-m", "init")
    }

    private fun producers() = ArtifactManifestParser(project).parseYamlContent(manifest, "manifest.yaml").also { assertEquals(emptyList<Any>(), it.problems) }.producers.associateBy { it.id }

    fun testARealRunGivesTheRecordAndFingerprintThePluginExpects() {
        if (executable == null) { println("acadus-exp not found; skipping"); return }
        setUpProject()
        val train = producers().getValue("train")

        val result = AcadusExpRunner(project).run(RunRequest(train, params = mapOf("lr" to "0.5"), seed = 7), EmptyProgressIndicator())

        assertTrue(result.stderr, result.succeeded)
        assertEquals(RunnerKind.ACADUS_EXP, result.runner)
        assertTrue(result.stdout, result.stdout.startsWith("lr 0.5 ['--lr', '0.5']"))
        assertEquals("warn\n", result.stderr)
        assertEquals("finished", result.state)

        // The record is one the plugin reads, and says what ran.
        val record = RunRecords.parse(File(baseDir, ".acadus/runs/${result.runId}.json").readText())
        assertEquals("acadus-exp", record.runner)
        assertEquals(RunState.FINISHED, record.state)
        assertEquals(7L, record.seed)
        assertEquals("0.5", record.params!!["lr"].toString())
        assertEquals(2, record.fingerprintVersion)

        // The fingerprint under the plugin's own version 2 rules, with the identity, params, and seed the record states.
        val own = InputsHash.v2(DiskTree(baseDir), train, record.environmentIdentity!!, record.params, record.seed)
        assertEquals("inputs hash: acadus-exp and the plugin's code must agree", own, record.inputsHash)
        for (artifact in train.artifacts) {
            val bytes = File(baseDir, artifact.path).readBytes()
            assertEquals("output hash of ${artifact.id}", OutputHash.of(artifact, bytes), record.outputsHash[artifact.id])
        }
        // The git state of the run, by the plugin's own rules.
        val state = GitHead.inspect(File(baseDir, "scripts/train.py"), listOf("scripts/train.py", "data/in.csv"), baseDir)
        assertEquals(state.commit, record.producedAtCommit)
        assertEquals(state.dirty, record.producedDirty)
        assertTrue(record.inGit)
    }

    fun testACommandProducerRunsThroughAcadusExp() {
        if (executable == null) return
        setUpProject()

        val result = AcadusExpRunner(project).run(RunRequest(producers().getValue("shellp")), EmptyProgressIndicator())

        assertTrue(result.stderr, result.succeeded)
        assertEquals("from-shell\n", File(baseDir, "out/shell.txt").readText())
    }

    fun testAnUnknownTargetFailsWithItsCodeAndNoRun() {
        if (executable == null) return
        setUpProject()

        val result = AcadusExpRunner(project).run(RunRequest(producers().getValue("train"), target = "nowhere"), EmptyProgressIndicator())

        assertFalse(result.succeeded)
        assertEquals("unknown-target", result.failureCode)
        assertNull(result.runId)
    }

    fun testCancellingARealRunStopsIt() {
        if (executable == null) return
        setUpProject()
        val indicator = EmptyProgressIndicator()
        Thread { Thread.sleep(3_000); indicator.cancel() }.start()

        val result = AcadusExpRunner(project).run(RunRequest(producers().getValue("slow")), indicator)

        assertTrue(result.cancelled)
        assertEquals("cancelled", result.state)
        assertFalse(project.service<RunMonitorService>().hasActiveRecords())
    }

    fun testARunInFlightIsFoundByRunsActiveAndCancelledFromTheMonitor() {
        if (executable == null) return
        setUpProject()
        val monitor = project.service<RunMonitorService>()
        val started = AcadusExpCli.run(executable!!, baseDir, listOf("run", "slow", "--detach"))
        assertTrue(started.failureMessage(), started.ok)
        val runId = started.string("run_id")!!
        try {
            assertTrue(monitor.hasJobFiles())

            val resumed = monitor.resumeInFlight(startTasks = false)

            assertEquals(listOf(runId), resumed.map { it.runId })
            assertTrue(resumed.single().isActive)
            assertEquals("cancelled", monitor.cancel(runId)!!.state)
            assertTrue(monitor.resumeInFlight(startTasks = false).isEmpty())
        } finally {
            AcadusExpCli.run(executable!!, baseDir, listOf("cancel", runId))
        }
    }

    fun testTargetsListAndCheckOnTheImplicitLocalTarget() {
        if (executable == null) return
        setUpProject()

        val list = TargetCatalog.list(project)
        assertNull(list.error)
        assertEquals(listOf("local"), list.targets.map { it.name })

        // No name: the default target, which is the implicit local one.
        val check = TargetCatalog.check(project, null)
        assertTrue(check.error ?: check.checks.toString(), check.ok)
        assertTrue(check.checks.any { it.check == "workdir" })
    }
}
