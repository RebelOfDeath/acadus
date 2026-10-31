package com.jetbrains.acadus.implementation

import com.intellij.openapi.components.service
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.agents.AgentRole
import com.jetbrains.acadus.settings.AcadusProjectSettings
import com.jetbrains.acadus.settings.AcadusRunnerSettings
import com.jetbrains.acadus.settings.AcadusSettings
import com.jetbrains.acadus.settings.AgentRoleEntry
import com.jetbrains.acadus.settings.RunnerKind
import java.io.File
import java.nio.file.Files

/**
 * Opt-in, never part of `check` or CI (the class name ends in `AgentIntegrationTest`; see
 * `build.gradle.kts`): `./gradlew agentIntegrationTest --tests '*ImplementationAgentIntegrationTest'`.
 *
 * Runs the whole flow with a real agent on a tiny scratch project: a real acadus-kb knowledge base with
 * one trivial idea, a plan from a real `plan` job, an implement job with the real acadus-exp wired over
 * MCP (`acadus-exp --project ROOT serve mcp`), the smoke run through acadus-exp, and feedback filed in
 * the scratch knowledge base. It uses real model calls, kept small (6 minutes and 1 USD per engine), and
 * skips when a tool is missing. Paths of the tools come from the environment:
 * `ACADUS_KB_BIN` and `ACADUS_EXP_BIN`. The outcome of each run is written to `$TMPDIR/implementation-<engine>.txt`.
 */
class ImplementationAgentIntegrationTest : BasePlatformTestCase() {

    private val kbBin = System.getenv("ACADUS_KB_BIN").orEmpty()
    private val expBin = System.getenv("ACADUS_EXP_BIN").orEmpty()
    private lateinit var base: File
    private lateinit var scratch: File
    private lateinit var savedSettings: AcadusSettings.State
    private lateinit var savedRoles: MutableList<AgentRoleEntry>
    private lateinit var savedRunner: AcadusRunnerSettings.State
    private var savedEngine = ""

    fun testWithClaudeCli() = runFlow("claude-cli")

    fun testWithCodexCli() = runFlow("codex-cli")

    private fun have(path: String) = path.isNotBlank() && File(path).canExecute()

    private fun runFlow(engine: String) {
        if (!have(kbBin) || !have(expBin)) { println("skipped: set ACADUS_KB_BIN and ACADUS_EXP_BIN"); return }
        if (ProcessBuilder(if (engine == "claude-cli") "claude" else "codex", "--version").runCatching { start().waitFor() }.getOrNull() != 0) { println("skipped: $engine not installed"); return }
        setUpProject(engine)
        val ideaId = createIdea()
        val plans = PlanService.getInstance(project)
        val impl = ImplementationService.getInstance(project)
        val report = StringBuilder("engine: $engine\n")
        try {
            val draft = plans.planFromIdea(ideaId)
            report.appendLine("plan: ${draft.id} smoke=${draft.smoke} criteria=${draft.acceptanceCriteria.size}")
            val approved = plans.approve(draft.id, "integration-test")
            GitWork(base).commitFiles("Add plan ${approved.id}", ".acadus/plans/${approved.id}.md")

            val outcome = impl.implement(approved.id)
            val r = outcome.record
            report.appendLine("record: ${r.id} state=${r.state} head=${r.headCommit} producers=${r.producers}")
            r.checks.forEach { report.appendLine("check ${it.check}: ${it.status} ${it.message.orEmpty().take(300)}") }
            report.appendLine("agent: status=${outcome.agent.status} cost=${outcome.agent.usage?.costUsd} turns=${outcome.agent.usage?.turns} error=${outcome.agent.error}")
            report.appendLine("warnings: ${outcome.warnings}")
            val jobRecord = File(base, ".acadus/agent-jobs/${r.agent.jobId}.json")
            report.appendLine("job record: mcpServers=" + Regex("\"mcpServers\":\\s*\\[(.*?)]", RegexOption.DOT_MATCHES_ALL).find(jobRecord.readText())?.groupValues?.get(1)?.replace(Regex("\\s+"), " ") +
                " transcript=" + Regex("\"transcript\": \"(.*?)\"").find(jobRecord.readText())?.groupValues?.get(1))
            // The exact wiring the agent gets for acadus-exp: `acadus-exp --project ROOT serve mcp` answers over MCP.
            val client = com.jetbrains.acadus.adapters.kb.AcadusKbMcpClient(
                com.intellij.execution.configurations.GeneralCommandLine(expBin, "--project", outcome.worktree.path, "serve", "mcp"), 30_000
            )
            try {
                client.start()
                report.appendLine("acadus-exp serve mcp: started and initialized")
            } finally { client.close() }
            report.appendLine("commits:\n" + GitWork(outcome.worktree).run("log", "--format=%h %s", "${r.baseCommit}..HEAD").out)
            val summary = outcome.summary
            report.appendLine("summary: $summary")
            val drafts = summary?.let { FeedbackService.getInstance(project).draft(approved, it) }.orEmpty()
            report.appendLine("drafts: ${drafts.map { "${it.kind}:${it.label.ifBlank { it.statement.take(60) }}" }}")
            // A real run often has nothing hard to report; file one proposal of each kind anyway, so the real CLI is exercised.
            val probes = drafts + listOf(
                ProposalDraft(DraftKind.SUGGEST, ideaId, "question", "Does it hold for 1 to 100", "Does the script still reproduce for 1 to 100?", "Integration test."),
                ProposalDraft(DraftKind.EDIT, ideaId, "", "", "A one-file Python script computes the sum of 1 to 10 into out/sum.json, reproducibly.", "Integration test.")
            )
            run {
                val filed = FeedbackService.getInstance(project).file(probes)
                assertEquals(probes.size, filed.size)
                impl.recordSuggestions(approved.id, filed.map { it.id })
                report.appendLine("filed: ${filed.map { it.id }}")
                assertEquals(filed.map { it.id }, ImplementationRecord.read(ImplementationRecord.file(outcome.worktree, r.id))!!.suggestions)
            }

            // Whatever the agent did, the record must be a valid, committed record with full commit ids.
            val file = ImplementationRecord.file(outcome.worktree, r.id)
            val errors = SchemaCheck.implementationRecord().validate(kotlinx.serialization.json.Json.parseToJsonElement(file.readText()))
            assertEmpty(errors)
            assertTrue(Regex("^[0-9a-f]{40}$").matches(r.baseCommit))
            assertEquals(r.state != "running", true)
        } finally {
            File(System.getProperty("java.io.tmpdir"), "implementation-$engine.txt").writeText(report.toString())
            println(report)
        }
    }

    private fun setUpProject(engine: String) {
        base = File(project.basePath!!)
        scratch = Files.createTempDirectory("acadus-impl-int").toFile()
        val s = AcadusSettings.getInstance().state
        savedSettings = s.copy()
        savedRoles = s.agentRoles
        savedEngine = s.agentDefaultEngine
        savedRunner = AcadusRunnerSettings.getInstance(project).state.copy()
        s.agentRoles = mutableListOf(AgentRoleEntry().also { it.role = AgentRole.PLAN; it.engine = engine }, AgentRoleEntry().also { it.role = AgentRole.IMPLEMENT; it.engine = engine })
        s.acadusKbExecutablePath = kbBin
        s.implementTimeoutMinutes = 6
        s.implementMaxCostUsd = 1.0
        s.implementMcpIde = false
        AcadusRunnerSettings.getInstance(project).state.apply { runner = RunnerKind.ACADUS_EXP; acadusExpExecutablePath = expBin }
        AcadusProjectSettings.getInstance(project).state.apply {
            implementationWorktreeRoot = File(scratch, "worktrees").path
            knowledgeBaseConnection = "folder"; knowledgeBaseExternalPath = ""; knowledgeBaseCommand = ""; knowledgeBaseServerUrl = ""
        }
        listOf(".git", ".acadus", "scripts", "literature", ".gitignore", "out").forEach { File(base, it).deleteRecursively() }
        File(base, ".acadus").mkdirs()
        File(base, ".acadus/manifest.yaml").writeText("version: 1\nproducers: []\n")
        File(base, ".gitignore").writeText(".acadus/runs/\n.acadus/agent-jobs/\n.acadus-kb/\nliterature/\n")
        sh(base, "git", "init", "-q", "-b", "main")
        sh(base, "git", "config", "user.email", "test@example.org")
        sh(base, "git", "config", "user.name", "Test")
        sh(base, "git", "add", ".acadus/manifest.yaml", ".gitignore")
        sh(base, "git", "commit", "-q", "-m", "Start the project")
    }

    private fun createIdea(): String {
        sh(base, kbBin, "-q", "init", "literature", "--name", "scratch", "--no-git")
        val kb = File(base, "literature")
        sh(kb, kbBin, "--kb", kb.path, "-q", "extensions", "enable", "ideation")
        val out = sh(kb, kbBin, "--kb", kb.path, "-q", "ideation", "new", "--type", "hypothesis", "--title", "Sum of one to ten",
            "--statement", "A one-file Python script can compute the sum of 1 to 10 and write it to out/sum.json, and a run of it is reproducible.",
            "--user", "test@example.org")
        return Regex("\"id\": \"(idea-[a-z0-9-]+)\"").find(out)!!.groupValues[1]
    }

    private fun sh(dir: File, vararg cmd: String): String {
        val p = ProcessBuilder(*cmd).directory(dir).redirectErrorStream(true).also { it.environment()["ACADUS_USER"] = "test@example.org" }.start()
        val out = p.inputStream.readBytes().toString(Charsets.UTF_8)
        check(p.waitFor() == 0) { "${cmd.joinToString(" ")} failed: $out" }
        return out
    }

    override fun tearDown() {
        try {
            if (::savedSettings.isInitialized) {
                val s = AcadusSettings.getInstance().state
                s.agentRoles = savedRoles
                s.acadusKbExecutablePath = savedSettings.acadusKbExecutablePath
                s.implementTimeoutMinutes = savedSettings.implementTimeoutMinutes
                s.implementMaxCostUsd = savedSettings.implementMaxCostUsd
                s.implementMcpIde = savedSettings.implementMcpIde
                AcadusRunnerSettings.getInstance(project).loadState(savedRunner)
                AcadusProjectSettings.getInstance(project).state.implementationWorktreeRoot = ""
                listOf(".git", ".acadus", "scripts", "literature", ".gitignore", "out").forEach { File(base, it).deleteRecursively() }
                scratch.deleteRecursively()
            }
        } finally {
            super.tearDown()
        }
    }
}
