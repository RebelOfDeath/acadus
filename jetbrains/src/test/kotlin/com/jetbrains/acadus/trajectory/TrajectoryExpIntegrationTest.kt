package com.jetbrains.acadus.trajectory

import com.jetbrains.acadus.adapters.exp.AcadusExpCli
import com.jetbrains.acadus.adapters.exp.ExperimentService
import com.jetbrains.acadus.agents.AgentKind
import com.jetbrains.acadus.agents.AgentResult
import com.jetbrains.acadus.agents.AgentStatus
import com.jetbrains.acadus.agents.AgentTestCase
import com.jetbrains.acadus.engine.ExperimentResultRecorder
import com.jetbrains.acadus.implementation.GitWork
import com.jetbrains.acadus.implementation.ImplementationService
import com.jetbrains.acadus.implementation.PlanService
import com.jetbrains.acadus.settings.AcadusProjectSettings
import com.jetbrains.acadus.settings.AcadusRunnerSettings
import com.jetbrains.acadus.settings.AcadusSettings
import com.jetbrains.acadus.settings.RunnerKind
import com.intellij.openapi.components.service
import java.io.File
import java.nio.file.Files

/**
 * Opt-in (`./gradlew expIntegrationTest --tests '*TrajectoryExpIntegrationTest'`; the class name ends in
 * `ExpIntegrationTest`, so `check` skips it): the worked example of `docs/vision.md` on a scratch project, with the
 * real acadus-exp and the real acadus-kb and a FAKE agent engine, so nothing calls a model and nothing costs money.
 *
 * An idea in a scratch knowledge base (grounded in a paper when the knowledge base has one), a plan, an
 * implementation by the fake engine (a `train` producer that declares `tests`), a merge, a 2x2 experiment with two
 * seeds, a result recorded citing the experiment, and then the trajectory. Skips without both tools.
 *
 * Tools: `ACADUS_EXP_EXECUTABLE` (else the acadus-exp checkout's `.venv`, else PATH) and `ACADUS_KB_BIN`
 * (else `acadus-kb` on PATH). `ACADUS_KB_PAPERS` names a knowledge base folder to copy as the scratch one so it has papers
 * (acadus-kb's `tests/golden/kb` has six); without it the scratch knowledge base has none and the literature
 * event is skipped. The trajectory is written to `$TMPDIR/trajectory-integration.txt`.
 */
class TrajectoryExpIntegrationTest : AgentTestCase() {

    private lateinit var base: File
    private lateinit var scratch: File
    private var savedRunner: AcadusRunnerSettings.State? = null
    private var savedKbPath = ""
    private val created = listOf(".git", ".acadus", "scripts", "literature", ".gitignore", "out")

    private fun which(name: String): String? = System.getenv("PATH").orEmpty().split(File.pathSeparator).map { File(it, name) }.firstOrNull { it.canExecute() }?.path

    private fun expBin(): String? = System.getenv("ACADUS_EXP_EXECUTABLE")?.takeIf { File(it).canExecute() }
        ?: File(System.getProperty("user.home"), "Desktop/JetBrains/acadus/acadus-exp/.venv/bin/acadus-exp").takeIf { it.canExecute() }?.path
        ?: AcadusExpCli.detect(null).firstOrNull()?.path

    private fun kbBin(): String? = System.getenv("ACADUS_KB_BIN")?.takeIf { File(it).canExecute() } ?: which("acadus-kb")

    private fun sh(dir: File, vararg cmd: String): String {
        val p = ProcessBuilder(*cmd).directory(dir).redirectErrorStream(true).also {
            it.environment().putAll(mapOf("ACADUS_USER" to "test@example.org", "GIT_AUTHOR_NAME" to "t", "GIT_AUTHOR_EMAIL" to "test@example.org", "GIT_COMMITTER_NAME" to "t", "GIT_COMMITTER_EMAIL" to "test@example.org"))
        }.start()
        val out = p.inputStream.readBytes().toString(Charsets.UTF_8)
        check(p.waitFor() == 0) { "${cmd.joinToString(" ")} failed: $out" }
        return out
    }

    private val train = """
        import json, os
        lr = float(os.environ.get("ACADUS_PARAM_LR", "0.1")); depth = int(os.environ.get("ACADUS_PARAM_DEPTH", "2")); seed = int(os.environ.get("ACADUS_SEED", "0"))
        os.makedirs("out", exist_ok=True)
        json.dump({"acc": 0.5 + 0.05 * depth + lr * 0.1 + 0.01 * seed}, open("out/m.json", "w"))
    """.trimIndent() + "\n"

    override fun setUp() {
        super.setUp()
        base = File(project.basePath!!)
        scratch = Files.createTempDirectory("acadus-trajectory-int").toFile()
        savedRunner = AcadusRunnerSettings.getInstance(project).state.copy()
        savedKbPath = AcadusSettings.getInstance().state.acadusKbExecutablePath
        created.forEach { File(base, it).deleteRecursively() }
    }

    override fun tearDown() {
        try {
            savedRunner?.let { AcadusRunnerSettings.getInstance(project).loadState(it) }
            AcadusSettings.getInstance().state.acadusKbExecutablePath = savedKbPath
            AcadusProjectSettings.getInstance(project).state.implementationWorktreeRoot = ""
            created.forEach { File(base, it).deleteRecursively() }
            scratch.deleteRecursively()
        } finally {
            super.tearDown()
        }
    }

    fun testTheWorkedExampleRunsEndToEndAndTheTrajectoryTellsIt() {
        val exp = expBin()
        val kbTool = kbBin()
        if (exp == null || kbTool == null) { println("skipped: needs acadus-exp (ACADUS_EXP_EXECUTABLE) and acadus-kb (ACADUS_KB_BIN)"); return }
        AcadusRunnerSettings.getInstance(project).state.apply { runner = RunnerKind.ACADUS_EXP; acadusExpExecutablePath = exp }
        AcadusSettings.getInstance().state.acadusKbExecutablePath = kbTool
        AcadusProjectSettings.getInstance(project).state.apply {
            implementationWorktreeRoot = File(scratch, "worktrees").path
            knowledgeBaseConnection = "folder"; knowledgeBaseExternalPath = ""; knowledgeBaseCommand = ""; knowledgeBaseServerUrl = ""
        }
        val report = StringBuilder()

        // The project: a git repository with an empty manifest.
        File(base, ".acadus").mkdirs()
        File(base, ".acadus/manifest.yaml").writeText("version: 2\nproducers: []\n")
        File(base, ".gitignore").writeText(".acadus/runs/\n.acadus/work/\n.acadus/jobs/\n.acadus/graph.json\n.acadus/exports/\n.acadus/agent-jobs/\nliterature/\nout/\n")
        sh(base, "git", "init", "-q", "-b", "main")
        sh(base, "git", "add", "-A")
        sh(base, "git", "commit", "-q", "-m", "Start the project")

        // The knowledge base: a copy of one with papers when asked for, else an empty one; one idea, grounded when a paper exists.
        val papers = System.getenv("ACADUS_KB_PAPERS")?.let { File(it) }?.takeIf { File(it, "acadus-kb.toml").isFile }
        if (papers != null) papers.copyRecursively(File(base, "literature")) else sh(base, kbTool, "-q", "init", "literature", "--name", "scratch", "--no-git")
        val kb = File(base, "literature")
        // acadus-kb takes the acting person from the knowledge base repository's git user.email (the JVM's environment is not ours to set).
        sh(kb, "git", "init", "-q")
        sh(kb, "git", "config", "user.email", "test@example.org")
        fun kbCmd(vararg args: String) = sh(kb, kbTool, "--kb", kb.path, "-q", *args)
        kbCmd("extensions", "enable", "ideation")
        val ideaId = Regex("\"id\": \"(idea-[a-z0-9-]+)\"").find(kbCmd(
            "ideation", "new", "--type", "hypothesis", "--title", "Depth helps", "--statement", "Deeper models score higher on the probe task.", "--user", "test@example.org"
        ))!!.groupValues[1]
        val paper = File(kb, "papers").listFiles { f -> f.name.endsWith(".md") }.orEmpty().sortedBy { it.name }.firstOrNull()
        val claim = paper?.let { Regex("- id: (\\S+#c1)\\n\\s+kind: \\S+\\n\\s+text: (.+)").find(it.readText()) }
        var grounded = false
        if (claim != null) {
            val quote = claim.groupValues[2].trim().split(" ").take(5).joinToString(" ")
            kbCmd("ideation", "ground", ideaId, claim.groupValues[1], "--relation", "supports", "--evidence", quote, "--user", "test@example.org")
            grounded = true
        }
        report.appendLine("idea: $ideaId; literature grounding: " + if (grounded) "added on ${claim!!.groupValues[1]}" else "skipped (the scratch knowledge base has no paper; set ACADUS_KB_PAPERS)")

        // The plan, from a plan job answered by the fake engine; approved and committed.
        val planJson = """{"title":"Depth probe","brief":"Train at two depths and compare.","approach":"Add scripts/train.py and declare the train producer.","acceptance_criteria":["The producer writes out/m.json"],"smoke":{"producer":"train","params":{}},"out_of_scope":["The manuscript"]}"""
        val summaryJson = """{"summary":"Built the train producer","deviations":[],"assumptions_changed":[],"hard":[],"revised_statement":""}"""
        val manifest = """
            version: 2
            producers:
              - id: train
                run: {kind: python, script: scripts/train.py}
                params:
                  lr: {default: 0.1}
                  depth: {default: 2}
                artifacts:
                  - {id: acc, kind: value, path: out/m.json, selector: "${'$'}.acc"}
                tests:
                  - {idea: $ideaId, version: 1}
        """.trimIndent() + "\n"
        fake.behavior = { job, handle ->
            if (job.kind == AgentKind.COMPLETION) handle.complete(AgentResult(AgentStatus.SUCCEEDED, text = planJson))
            else {
                // The fake agent: adds the producer and its script in the worktree, and commits.
                val wt = job.workspace!!
                File(wt, "scripts").mkdirs()
                File(wt, "scripts/train.py").writeText(train)
                File(wt, ".acadus/manifest.yaml").writeText(manifest)
                val g = GitWork(wt)
                g.add("scripts/train.py", ".acadus/manifest.yaml")
                g.commit("Add the train producer")
                handle.complete(AgentResult(AgentStatus.SUCCEEDED, text = summaryJson))
            }
        }
        val plan = PlanService.getInstance(project).planFromIdea(ideaId).let { PlanService.getInstance(project).approve(it.id, "integration-test") }
        GitWork(base).commitFiles("Add plan ${plan.id}", ".acadus/plans/${plan.id}.md")
        report.appendLine("plan: ${plan.id} for ${plan.idea.short}")

        // The implementation by the fake agent, with the real smoke run through acadus-exp; then the merge, as a person would do.
        val outcome = ImplementationService.getInstance(project).implement(plan.id)
        report.appendLine("implementation: ${outcome.record.id} state=${outcome.record.state} checks=" + outcome.record.checks.joinToString { "${it.check}:${it.status}" })
        assertEquals("done", outcome.record.state)
        sh(base, "git", "merge", "--no-edit", "-q", "acadus/${plan.id}")

        // The experiment: 2 learning rates x 2 depths x 2 seeds, committed, run through the real acadus-exp.
        File(base, ".acadus/experiments").mkdirs()
        File(base, ".acadus/experiments/sweep.yaml").writeText(
            "id: sweep\nproducer: train\ntests: {idea: $ideaId, version: 1}\nparams:\n  grid:\n    lr: [0.1, 0.01]\n    depth: [2, 4]\nseeds: {count: 2}\nbudget: {max_runs: 20}\n"
        )
        sh(base, "git", "add", ".acadus/experiments/sweep.yaml")
        sh(base, "git", "commit", "-q", "-m", "Add the sweep experiment")
        val experiments = project.service<ExperimentService>()
        val started = experiments.start("sweep", null)
        assertTrue(started.error, started.ok)
        val status = experiments.status("sweep").value!!
        assertEquals(8, status.counts.finished)

        // The result, recorded through the plugin's recorder, citing every run.
        val recorded = ExperimentResultRecorder(project).record("sweep", "supports", "Depth 4 scored higher at both learning rates.", "", null)
        assertTrue(recorded.message, recorded.success)
        report.appendLine("result: ${recorded.resultId} citing ${recorded.runs} runs (experiment block included: ${recorded.experimentIncluded})")

        // The trajectory.
        val trajectory = TrajectoryService.getInstance(project).load(ideaId)
        val lines = trajectory.lines()
        report.appendLine("\ntrajectory (${trajectory.events.size} events; notes: ${trajectory.notes}):")
        lines.forEach { report.appendLine("  $it") }
        File(System.getProperty("java.io.tmpdir"), "trajectory-integration.txt").writeText(report.toString())
        println(report)

        val kinds = trajectory.events.map { it.kind }
        assertEquals(if (grounded) 1 else 0, kinds.count { it == EventKind.GROUNDING })
        assertEquals(1, kinds.count { it == EventKind.PLAN })
        assertEquals(1, kinds.count { it == EventKind.CODE })
        assertEquals(1, kinds.count { it == EventKind.EXPERIMENT })
        assertEquals(1, kinds.count { it == EventKind.RESULT })
        // Eight runs plus the aggregate record.
        assertTrue(kinds.count { it == EventKind.RUN } >= 8)
        // The worked example in order: grounding, plan, code, experiment, runs, result.
        val first = { k: EventKind -> kinds.indexOf(k) }
        val order = listOfNotNull(EventKind.GROUNDING.takeIf { grounded }, EventKind.PLAN, EventKind.CODE, EventKind.EXPERIMENT, EventKind.RUN, EventKind.RESULT)
        assertEquals(order.map(first).sorted(), order.map(first))
        assertTrue(kinds.indexOf(EventKind.RESULT) > kinds.lastIndexOf(EventKind.RUN))
        // The implementation is one event seen from both sides: the record, and the runs' commit range in the knowledge base.
        assertEquals(setOf(Side.KB, Side.PROJECT), trajectory.events.single { it.kind == EventKind.CODE }.sides)
        assertEquals(setOf(Side.KB, Side.PROJECT), trajectory.events.single { it.kind == EventKind.EXPERIMENT }.sides)
    }
}
