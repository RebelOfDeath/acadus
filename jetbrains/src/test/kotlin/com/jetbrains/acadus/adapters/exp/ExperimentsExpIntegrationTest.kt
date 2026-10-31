package com.jetbrains.acadus.adapters.exp

import com.intellij.openapi.components.service
import com.intellij.openapi.project.guessProjectDir
import com.intellij.testFramework.VfsTestUtil
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.intellij.testFramework.replaceService
import com.jetbrains.acadus.adapters.VcsProvenanceService
import com.jetbrains.acadus.engine.ExperimentOrigin
import com.jetbrains.acadus.engine.ExperimentPromotion
import com.jetbrains.acadus.engine.FingerprintService
import com.jetbrains.acadus.engine.ManifestWriteService
import com.jetbrains.acadus.engine.PromotionRequest
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.StalenessDetector
import com.jetbrains.acadus.engine.ExperimentSupersession
import com.jetbrains.acadus.model.StaleReason
import com.jetbrains.acadus.settings.AcadusRunnerSettings
import com.jetbrains.acadus.settings.RunnerKind
import java.io.File

/**
 * Opt-in (`./gradlew expIntegrationTest`): a real 2x2 experiment (two learning rates, two depths,
 * two seeds) through the real acadus-exp on a scratch git project: run, compare, aggregate, promote
 * a mean into a .tex file, and fix a binding that a rerun superseded. Skips without an acadus-exp.
 */
class ExperimentsExpIntegrationTest : BasePlatformTestCase() {

    private val baseDir get() = File(project.basePath!!)
    private var executable: String? = null
    private lateinit var saved: AcadusRunnerSettings.State
    private val created = listOf("scripts", "out", ".acadus", ".git", ".gitignore")

    private fun findExecutable(): String? {
        System.getenv("ACADUS_EXP_EXECUTABLE")?.takeIf { File(it).canExecute() }?.let { return it }
        File(System.getProperty("user.home"), "Desktop/JetBrains/acadus/acadus-exp/.venv/bin/acadus-exp").takeIf { it.canExecute() }?.let { return it.path }
        return AcadusExpCli.detect(null).firstOrNull()?.path
    }

    override fun setUp() {
        super.setUp()
        saved = AcadusRunnerSettings.getInstance(project).state.copy()
        executable = findExecutable()
        baseDir.mkdirs()
        created.forEach { File(baseDir, it).deleteRecursively() }
        if (executable != null) AcadusRunnerSettings.getInstance(project).state.apply { runner = RunnerKind.ACADUS_EXP; acadusExpExecutablePath = executable!! }
        project.replaceService(ManifestWriteService::class.java, object : ManifestWriteService(project) {
            override fun manifestFile(): File = File(baseDir, ".acadus/manifest.yaml")
        }, testRootDisposable)
        project.replaceService(VcsProvenanceService::class.java, object : VcsProvenanceService(project) {
            override fun currentCommit(): String? = null
            override fun isDirty(): Boolean = false
        }, testRootDisposable)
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
            it.environment().putAll(mapOf("GIT_AUTHOR_NAME" to "a", "GIT_AUTHOR_EMAIL" to "a@x", "GIT_COMMITTER_NAME" to "a", "GIT_COMMITTER_EMAIL" to "a@x"))
        }.start()
        val out = p.inputStream.bufferedReader().readText()
        assertEquals("git ${args.toList()}: $out", 0, p.waitFor())
    }

    /** The light fixture reads the in-memory file system: copy `.acadus/` there and rebuild. */
    private fun mirror() {
        val root = project.guessProjectDir()!!
        File(baseDir, ".acadus").walkTopDown().filter { it.isFile && it.length() < 1_000_000 && !it.path.contains("/jobs/") && !it.path.contains("/work/") }
            .forEach { VfsTestUtil.createFile(root, it.relativeTo(baseDir).path.replace('\\', '/'), it.readText()) }
        project.service<ProvenanceGraphService>().rebuild()
        project.service<StalenessDetector>().recomputeAll()
    }

    private fun setUpProject() {
        write(".acadus/manifest.yaml", """
            version: 2
            producers:
              - id: train
                run: {kind: python, script: scripts/train.py}
                params:
                  lr: {default: 0.1}
                  depth: {default: 2}
                artifacts:
                  - {id: acc, kind: value, path: out/m.json, selector: "${'$'}.acc"}
        """.trimIndent())
        write(".acadus/experiments/sweep.yaml", """
            id: sweep
            description: Learning rate against depth
            producer: train
            params:
              grid:
                lr: [0.1, 0.01]
                depth: [2, 4]
            seeds: {count: 2}
            budget: {max_runs: 20}
        """.trimIndent())
        write("scripts/train.py", """
            import json, os
            lr = float(os.environ["ACADUS_PARAM_LR"]); depth = int(os.environ["ACADUS_PARAM_DEPTH"]); seed = int(os.environ.get("ACADUS_SEED", "0"))
            os.makedirs("out", exist_ok=True)
            json.dump({"acc": 0.5 + 0.05 * depth + lr * 0.1 + 0.01 * seed}, open("out/m.json", "w"))
        """.trimIndent())
        write(".gitignore", ".acadus/runs/\n.acadus/work/\n.acadus/jobs/\n.acadus/graph.json\n.acadus/exports/\nout/\n")
        git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-q", "-m", "init")
    }

    fun testARealTwoByTwoSweepRunsComparesAggregatesAndPromotes() {
        if (executable == null) { println("acadus-exp not found; skipping"); return }
        setUpProject()
        val service = project.service<ExperimentService>()

        // The list sees the file before anything ran.
        val before = service.list().value!!.single()
        assertEquals("sweep", before.id)
        assertEquals("not-started", before.state)
        assertEquals(8, before.planned)

        // The plan, then the run (the background follow-up runs at once in a unit test).
        val plan = service.dryRun("sweep", null).value!!
        assertEquals(8, plan.runs)
        assertEquals(8, plan.toRun)
        val started = service.start("sweep", null)
        assertTrue(started.error, started.ok)
        val status = service.status("sweep").value!!
        assertEquals("complete", status.state)
        assertEquals(8, status.counts.finished)
        assertEquals(8, status.runs.count { it.runId != null && it.state == "finished" })

        // Compare: four configurations, two seeds each, with the means the script gives.
        val compare = service.compare("sweep").value!!
        assertEquals(4, compare.configurations.size)
        val c = compare.configurations.single { it.id == "depth_2_lr_0_1" }
        val acc = c.metrics.getValue("acc")
        assertEquals(2, acc.n)
        assertEquals(0.615, acc.mean!!, 1e-9)
        assertEquals(0.00707, acc.std!!, 1e-4)
        assertEquals(0.61, acc.min!!, 1e-9)
        assertEquals(0.62, acc.max!!, 1e-9)

        // Aggregate writes the file the manuscript binds.
        val aggregate = service.aggregate("sweep")
        assertTrue(aggregate.error, aggregate.ok)
        val aggFile = File(baseDir, ".acadus/experiments/sweep/aggregate.json")
        assertTrue(aggFile.isFile)
        assertTrue(aggFile.readText().contains("\"by_id\""))
        mirror()

        // Promote a mean into an open .tex file.
        myFixture.configureByText("paper.tex", "\\documentclass{article}\n\\begin{document}\nAccuracy <caret>.\n\\end{document}\n")
        val promotion = object : ExperimentPromotion(project) { override fun syncRebuild() = this@ExperimentsExpIntegrationTest.mirror() }
        val result = promotion.promote(PromotionRequest("sweep", "acc", configId = "depth_2_lr_0_1"), myFixture.editor)
        assertTrue(result.inserted)
        assertEquals("Accuracy \\acadusvalue{${result.artifactId}}.", myFixture.editor.document.text.lines()[2])
        val graph = project.service<ProvenanceGraphService>()
        assertEquals("0.615", FingerprintService(project).extractFormattedValue(graph.artifactDecl(result.artifactId)!!))
        assertEquals(1, graph.bindingsForArtifact(result.artifactId).size)
        assertNull("the aggregate cites every finished run", ExperimentSupersession.check(baseDir, ExperimentOrigin.of(graph.artifactDecl(result.artifactId)!!, baseDir)!!))

        // The manifest the plugin wrote is one acadus-exp accepts: the experiment still lists as valid.
        assertTrue(service.list().value!!.single { it.id == "sweep" }.valid)

        // A rerun finishes newer runs of every configuration: the binding is superseded, and the fix aggregates again.
        val rerun = service.start("sweep", null, rerun = true)
        assertTrue(rerun.error, rerun.ok)
        val superseded = ExperimentSupersession.check(baseDir, ExperimentOrigin.of(graph.artifactDecl(result.artifactId)!!, baseDir)!!)
        assertNotNull(superseded)
        assertEquals(2, superseded!!.newerRuns.size)
        val message = promotion.updateToLatest(result.artifactId)
        assertTrue(message, "Aggregated 'sweep' again" in message)
        assertNull(ExperimentSupersession.check(baseDir, ExperimentOrigin.of(graph.artifactDecl(result.artifactId)!!, baseDir)!!))
        assertEquals(StaleReason.NONE, project.service<StalenessDetector>().statusFor(result.artifactId, fresh = true).reason)
    }

    fun testASingleRunValueIsPinnedFromTheRealStateFile() {
        if (executable == null) return
        setUpProject()
        val service = project.service<ExperimentService>()
        assertTrue(service.start("sweep", null).ok)
        val run = service.status("sweep").value!!.runs.first { it.seed == 1L }
        mirror()

        val promotion = object : ExperimentPromotion(project) { override fun syncRebuild() = this@ExperimentsExpIntegrationTest.mirror() }
        val result = promotion.promote(PromotionRequest("sweep", "acc", runId = run.runId!!), null)

        assertFalse(result.inserted)
        val graph = project.service<ProvenanceGraphService>()
        assertEquals(ExperimentOrigin.PinnedRun("sweep", run.runId!!, "acc"), ExperimentOrigin.of(graph.artifactDecl(result.artifactId)!!, baseDir))
        assertNotNull(FingerprintService(project).extractFormattedValue(graph.artifactDecl(result.artifactId)!!))
    }

    fun testCancellingAnExperimentWithNothingInProgressIsANoOpForTheDriver() {
        if (executable == null) return
        setUpProject()
        val service = project.service<ExperimentService>()
        assertTrue(service.start("sweep", null).ok)

        val cancelled = AcadusExpCli.run(executable!!, baseDir, listOf("experiment", "cancel", "sweep"))

        assertEquals("no-op", cancelled.status)
    }

    fun testAnUnknownExperimentAndAnInvalidOneFailWithTheirCodes() {
        if (executable == null) return
        setUpProject()
        write(".acadus/experiments/bad.yaml", "id: bad\nproducer: nope\nbudget: {max_runs: 1}\n")
        val service = project.service<ExperimentService>()

        assertEquals("experiment-not-found", service.status("missing").code)
        assertEquals("invalid-experiment", service.dryRun("bad", null).code)
        val entry = service.list().value!!.single { it.id == "bad" }
        assertFalse(entry.valid)
        assertTrue(entry.problems.isNotEmpty())
        // Nothing ran: compare says so.
        assertEquals("experiment-not-run", service.compare("sweep").code)
    }
}
