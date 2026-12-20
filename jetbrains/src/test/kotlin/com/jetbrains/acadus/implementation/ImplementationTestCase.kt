package com.jetbrains.acadus.implementation

import com.intellij.openapi.components.service
import com.jetbrains.acadus.adapters.kb.FakeAcadusKb
import com.jetbrains.acadus.agents.AgentResult
import com.jetbrains.acadus.agents.AgentStatus
import com.jetbrains.acadus.agents.AgentTestCase
import com.jetbrains.acadus.settings.AcadusProjectSettings
import com.jetbrains.acadus.settings.AcadusSettings
import java.io.File
import java.nio.file.Files

/**
 * A project that is a git repository with one commit, a fake acadus-kb, a worktree folder in a
 * scratch directory, and a smoke runner a test scripts. The fake engine's default behaviour is an
 * agent that adds the `probe` producer with `tests`, commits it, and answers with a summary.
 */
abstract class ImplementationTestCase : AgentTestCase() {

    protected lateinit var base: File
    protected lateinit var scratch: File
    protected lateinit var worktrees: File
    protected lateinit var kb: FakeAcadusKb
    protected val ideaId = "idea-trust-probe-l5hip2"
    protected val plans get() = PlanService.getInstance(project)
    protected val impl get() = ImplementationService.getInstance(project)
    protected val smokeCalls = mutableListOf<Triple<File, String, SmokeConfig>>()
    protected var smoke: (File) -> SmokeResult = { SmokeResult(true, "probe-2026-10-31T10-00-00-001", "probe-2026-10-31T10-00-00-001") }
    private var savedExecutable = ""
    private var savedSettings: AcadusSettings.State? = null

    protected val summaryJson = """{"summary":"Built the probe producer","deviations":["Used a smaller sample"],"assumptions_changed":["Latency matters less than expected"],"hard":["The CSV has no header row"],"revised_statement":""}"""

    protected val validManifest = """
        version: 1
        producers:
          - id: existing
            script: scripts/existing.py
            artifacts:
              - {id: e, kind: value, path: out/e.json, selector: "${'$'}.e"}
    """.trimIndent() + "\n"

    protected fun manifestWithProbe(tests: Boolean = true) = buildString {
        append(validManifest)
        append("  - id: probe\n    script: scripts/probe.py\n    artifacts:\n      - {id: m, kind: value, path: out/m.json, selector: \"\$.m\"}\n")
        if (tests) append("    tests:\n      - idea: $ideaId\n        version: 2\n")
    }

    override fun setUp() {
        super.setUp()
        base = File(project.basePath!!)
        scratch = Files.createTempDirectory("acadus-impl").toFile()
        worktrees = File(scratch, "worktrees")
        savedExecutable = AcadusSettings.getInstance().state.acadusKbExecutablePath
        savedSettings = AcadusSettings.getInstance().state.copy()
        AcadusProjectSettings.getInstance(project).state.apply {
            implementationWorktreeRoot = worktrees.path
            knowledgeBaseExternalPath = ""
            knowledgeBaseAgentsConnectedPath = ""
            knowledgeBaseConnection = "folder"
            knowledgeBaseCommand = ""
            knowledgeBaseServerUrl = ""
        }
        cleanBase()
        initRepository()
        kb = FakeAcadusKb(File(scratch, "kb").also { it.mkdirs() }, "2.0.0")
        AcadusSettings.getInstance().state.acadusKbExecutablePath = kb.executable.path
        File(base, "literature").mkdirs()
        File(base, "literature/acadus-kb.toml").writeText("[kb]\nname = \"t\"\n")
        impl.smokeRunner = SmokeRunner { wt, producer, config, _ ->
            smokeCalls += Triple(wt, producer.id, config)
            smoke(wt)
        }
        fake.behavior = { job, handle -> agentWork(job.workspace!!, handle) }
    }

    override fun tearDown() {
        try {
            AcadusSettings.getInstance().state.acadusKbExecutablePath = savedExecutable
            savedSettings?.let { s ->
                val st = AcadusSettings.getInstance().state
                st.implementTimeoutMinutes = s.implementTimeoutMinutes
                st.implementMaxCostUsd = s.implementMaxCostUsd
                st.implementMcpIde = s.implementMcpIde
                st.implementMcpKb = s.implementMcpKb
                st.implementMcpExp = s.implementMcpExp
            }
            AcadusProjectSettings.getInstance(project).state.implementationWorktreeRoot = ""
            cleanBase()
            scratch.deleteRecursively()
        } finally {
            super.tearDown()
        }
    }

    private fun cleanBase() {
        listOf(".git", ".acadus", "scripts", "literature", ".gitignore", "out").forEach { File(base, it).deleteRecursively() }
    }

    /** The [ImplementationException] [block] throws; fails when it throws nothing. */
    protected fun refused(block: () -> Unit): ImplementationException {
        try {
            block()
        } catch (e: ImplementationException) {
            return e
        }
        fail("expected an ImplementationException")
        throw IllegalStateException()
    }

    protected fun git(dir: File = base) = GitWork(dir)

    private fun initRepository() {
        File(base, ".acadus").mkdirs()
        File(base, ".acadus/manifest.yaml").writeText(validManifest)
        File(base, ".gitignore").writeText(".acadus/runs/\n.acadus/agent-jobs/\nliterature/\n")
        File(base, "scripts").mkdirs()
        File(base, "scripts/existing.py").writeText("print('existing')\n")
        ProcessBuilder("git", "init", "-q", "-b", "main").directory(base).start().waitFor()
        ProcessBuilder("git", "config", "user.email", "test@example.org").directory(base).start().waitFor()
        ProcessBuilder("git", "config", "user.name", "Test").directory(base).start().waitFor()
        val g = git()
        g.add(".acadus/manifest.yaml", ".gitignore", "scripts/existing.py")
        g.commit("Start the project")
    }

    /** What the scripted agent does in the worktree: adds `probe` (with tests unless told not to), commits, and answers. */
    protected fun agentWork(wt: File, handle: com.jetbrains.acadus.agents.CompletableAgentHandle, tests: Boolean = true, summary: String = summaryJson) {
        File(wt, "scripts").mkdirs()
        File(wt, "scripts/probe.py").writeText("print('probe')\n")
        File(wt, ".acadus/manifest.yaml").writeText(manifestWithProbe(tests))
        val g = git(wt)
        g.add("scripts/probe.py")
        g.commit("Add the probe script")
        g.add(".acadus/manifest.yaml")
        g.commit("Declare the probe producer")
        handle.complete(AgentResult(AgentStatus.SUCCEEDED, text = summary))
    }

    protected fun approvedPlan(commit: Boolean = true, smokeProducer: String = "probe"): Plan {
        val plan = Plan(
            id = "plan-trust-probe-m4n8r1", idea = IdeaRef(ideaId, 2, "kb-3vw0f207sqhmnf7wbj3bk3fda8"), status = PlanStatus.APPROVED,
            createdAt = "2026-10-31T09:00:00Z", approvedAt = "2026-10-31T09:05:00Z", approvedBy = "tester",
            title = "Trust probe", brief = "Measure calibration with and without uncertainty.", approach = "Add a probe script.",
            acceptanceCriteria = listOf("Producer `probe` declares tests: $ideaId@2."),
            smoke = SmokeConfig(smokeProducer, null, mapOf("n" to "5")), outOfScope = listOf("The manuscript")
        )
        plans.write(plan)
        if (commit) git().commitFiles("Add plan", ".acadus/plans/${plan.id}.md")
        return plan
    }

    protected val fullCommit = Regex("^[0-9a-f]{40}$")

    protected fun recordOf(outcome: ImplementationOutcome): ImplementationRecord = outcome.record

    protected fun assertValidRecord(file: File) {
        val json = kotlinx.serialization.json.Json.parseToJsonElement(file.readText())
        val errors = SchemaCheck.implementationRecord().validate(json)
        assertEmpty(errors)
        val id = (json as kotlinx.serialization.json.JsonObject)["id"].toString().trim('"')
        assertEquals("$id.json", file.name)
    }
}
