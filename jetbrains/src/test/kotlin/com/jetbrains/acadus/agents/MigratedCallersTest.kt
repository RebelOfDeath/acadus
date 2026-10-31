package com.jetbrains.acadus.agents

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.EmptyProgressIndicator
import com.jetbrains.acadus.adapters.AiRewriteService
import com.jetbrains.acadus.adapters.ArsAdapter
import com.jetbrains.acadus.adapters.ai.AgentJobRewriteBackend
import com.jetbrains.acadus.adapters.ai.RewriteOutcome
import com.jetbrains.acadus.engine.PaperTemplate
import com.jetbrains.acadus.engine.ProjectScaffolder
import com.jetbrains.acadus.engine.TemplateMigrationService
import com.jetbrains.acadus.settings.AcadusSettings
import com.jetbrains.acadus.settings.AiBackend
import com.jetbrains.acadus.settings.ArsMode
import java.io.File

/** The three callers that moved onto the agent job layer, each driven through a fake engine. */
class MigratedCallersTest : AgentTestCase() {

    private var savedArsMode = ArsMode.CLAUDE_CLI
    private var savedArsPath = ""
    private var savedCliPath = ""

    override fun setUp() {
        super.setUp()
        val state = AcadusSettings.getInstance().state
        savedArsMode = state.arsMode
        savedArsPath = state.arsExecutablePath
        savedCliPath = state.claudeCliExecutablePath
    }

    override fun tearDown() {
        try {
            val state = AcadusSettings.getInstance().state
            state.arsMode = savedArsMode
            state.arsExecutablePath = savedArsPath
            state.claudeCliExecutablePath = savedCliPath
        } finally {
            super.tearDown()
        }
    }

    private fun <T> offEdt(block: () -> T): T = ApplicationManager.getApplication().executeOnPooledThread<T> { block() }.get()

    // --- rewrites -------------------------------------------------------------------------------

    private fun rewriteBackend(timeoutSeconds: Int = 60) =
        AgentJobRewriteBackend(agents, PromptTemplates.load(PromptTemplates.REWRITE_SYSTEM), timeoutSeconds, "/fake/claude")

    fun testRewriteBackendSubmitsARewriteCompletionJob() {
        fake.reply("Accuracy is 95%.")
        val outcome = offEdt { rewriteBackend(timeoutSeconds = 30).propose("Accuracy is 92%.", "92%", "95%") }

        assertEquals(RewriteOutcome.Proposed("Accuracy is 95%."), outcome)
        val (job, _) = fake.submitted.single()
        assertEquals(AgentRole.REWRITE, job.role)
        assertEquals(AgentKind.COMPLETION, job.kind)
        assertEquals(PromptTemplates.load(PromptTemplates.REWRITE_SYSTEM).text, job.systemPrompt)
        assertEquals(PromptRef("rewrite.system", 1), job.promptTemplate)
        assertEquals("/fake/claude", job.executable)
        assertEquals(30_000L, job.limits.timeoutMs)
        assertTrue(job.prompt.endsWith("Original sentence: Accuracy is 92%.\nOld value: 92%\nNew value: 95%\nRewrite the sentence."))
    }

    fun testRewriteBackendKeepsTheSentinelDiscipline() {
        fake.reply("Accuracy is 95% now.")
        val outcome = offEdt { rewriteBackend().propose("Accuracy is «P1» at 92%.", "92%", "95%") }
        assertEquals(RewriteOutcome.Degraded("Accuracy is «P1» at 92%.", "model dropped sentinels: «P1»"), outcome)
    }

    fun testFailedJobDegradesToSubstitutionWithTheReason() {
        fake.behavior = { _, handle -> handle.complete(AgentResult(AgentStatus.FAILED, error = "Not logged in")) }
        val outcome = offEdt { rewriteBackend().propose("Accuracy is 92%.", "92%", "95%") }

        assertEquals(RewriteOutcome.Degraded("Accuracy is 95%.", "Not logged in"), outcome)
    }

    fun testTimedOutJobDegradesWithAReason() {
        fake.behavior = { _, handle -> handle.complete(AgentResult(AgentStatus.TIMED_OUT)) }
        val outcome = offEdt { rewriteBackend().propose("Accuracy is 92%.", "92%", "95%") }

        assertEquals(RewriteOutcome.Degraded("Accuracy is 95%.", "the rewrite timed out"), outcome)
    }

    fun testAiRewriteServiceRunsRewritesAsJobsOnTheRoleEngineAndPassesNoClaudePathToOtherEngines() {
        val state = AcadusSettings.getInstance().state
        state.aiBackend = AiBackend.CLAUDE_CLI
        state.claudeCliExecutablePath = "/fake/claude"
        setRow(AgentRole.REWRITE, engine = "fake", model = "row-model")
        fake.reply("We reached 95% accuracy.")

        val result = offEdt { project.service<AiRewriteService>().proposeRewrite("We reached 92% accuracy.", "92%", "95%") }

        assertEquals("We reached 95% accuracy.", result)
        val (job, model) = fake.submitted.single()
        assertEquals("row-model", model)
        assertNull("the Claude path is for the claude-cli engine only", job.executable)
    }

    fun testAiRewriteServicePassesTheClaudePathToTheClaudeEngine() {
        val script = File.createTempFile("fake-claude", ".sh")
        try {
            script.writeText("#!/bin/sh\necho '{\"result\":\"We reached 95% accuracy.\"}'\n")
            script.setExecutable(true)
            val state = AcadusSettings.getInstance().state
            state.aiBackend = AiBackend.CLAUDE_CLI
            state.claudeCliExecutablePath = script.absolutePath
            setRow(AgentRole.REWRITE, engine = "claude-cli")

            val result = offEdt { project.service<AiRewriteService>().proposeRewrite("We reached 92% accuracy.", "92%", "95%") }

            assertEquals("We reached 95% accuracy.", result)
            assertTrue("the stand-in ran as the engine, not the fake", fake.submitted.isEmpty())
        } finally {
            script.delete()
        }
    }

    fun testAiRewriteServiceWithNoneBackendNeverSubmitsAJob() {
        AcadusSettings.getInstance().state.aiBackend = AiBackend.NONE
        val result = offEdt { project.service<AiRewriteService>().proposeRewrite("We reached 92% accuracy.", "92%", "95%") }
        assertEquals("We reached 95% accuracy.", result)
        assertTrue(fake.submitted.isEmpty())
    }

    // --- citation check -------------------------------------------------------------------------

    private fun citationCheck(): com.jetbrains.acadus.model.CitationReport {
        val state = AcadusSettings.getInstance().state
        state.arsMode = ArsMode.CLAUDE_CLI
        state.arsExecutablePath = "/fake/ars-claude"
        return project.service<ArsAdapter>().checkCitations("references.bib", EmptyProgressIndicator())
    }

    fun testCitationCheckSubmitsASkillsJobWithAStructuredOutputSchema() {
        fake.reply("""{"version":1,"checked":4,"unresolved":[{"key":"smith2020","reason":"no DOI"}],"warnings":["w"]}""")

        val report = citationCheck()

        assertNull(report.failure)
        assertEquals(4, report.checked)
        assertEquals(listOf("smith2020"), report.unresolved)
        assertEquals("no DOI", report.unresolvedDetails.single().reason)
        val job = fake.submitted.single().first
        assertEquals(AgentRole.CITATION_CHECK, job.role)
        assertEquals(AgentKind.AGENTIC, job.kind)
        assertEquals(setOf(AgentCapability.CLAUDE_CODE_SKILLS), job.needs)
        assertEquals(PermissionProfile.READ_ONLY, job.permissions.profile)
        assertEquals(File(project.basePath!!), job.workspace)
        assertEquals("/fake/ars-claude", job.executable)
        assertEquals(120_000L, job.limits.timeoutMs)
        assertTrue(job.prompt.startsWith("/ars-citation-check\n\nCheck citations against the bibliography at references.bib. "))
        assertTrue(job.output is AgentOutput.JsonSchema)
    }

    fun testCitationCheckAcceptsAFencedReply() {
        fake.reply("Here:\n```json\n{\"checked\":1,\"unresolved\":[]}\n```")
        val report = citationCheck()
        assertNull(report.failure)
        assertEquals(1, report.checked)
    }

    fun testCitationCheckReplyWithoutTheReportShapeIsAFailure() {
        fake.reply("All citations look fine to me.")
        val report = citationCheck()
        assertTrue(report.failure!!, report.failure!!.startsWith("ARS replied without the expected JSON report:"))
        assertEquals(0, report.checked)
    }

    fun testCitationCheckReplyThatMissesRequiredFieldsIsAFailure() {
        fake.reply("""{"version":1}""")
        assertTrue(citationCheck().failure!!.startsWith("ARS replied without the expected JSON report:"))
    }

    fun testCitationCheckOnAnEngineWithoutSkillsIsRefusedWithTheReason() {
        val plain = FakeAgentEngine("plain", setOf(AgentCapability.COMPLETION, AgentCapability.AGENTIC))
        AgentEngine.EP_NAME.point.registerExtension(plain, testRootDisposable)
        setRow(AgentRole.CITATION_CHECK, engine = "plain")

        val report = citationCheck()

        assertTrue(report.failure!!, report.failure!!.startsWith("ARS check failed:") && report.failure!!.contains("claude code skills"))
        assertTrue(plain.submitted.isEmpty())
    }

    fun testCitationCheckTimeoutAndFailureMessages() {
        fake.behavior = { _, handle -> handle.complete(AgentResult(AgentStatus.TIMED_OUT)) }
        assertEquals("ARS did not answer within 120 seconds.", citationCheck().failure)

        fake.behavior = { _, handle -> handle.complete(AgentResult(AgentStatus.FAILED, error = "exploded")) }
        assertEquals("ARS check failed: exploded", citationCheck().failure)

        fake.behavior = { _, handle -> handle.complete(AgentResult(AgentStatus.CANCELLED)) }
        assertEquals("The citation check was cancelled.", citationCheck().failure)
    }

    // --- template migration ---------------------------------------------------------------------

    private fun scaffold(template: PaperTemplate): File {
        val dir = kotlin.io.path.createTempDirectory().toFile()
        ProjectScaffolder.scaffold(dir, "paper", ProjectScaffolder.ScaffoldOptions(paperTemplate = template.id))
        return dir
    }

    private fun migrate(dir: File) = project.service<TemplateMigrationService>()
        .prepareMigration(dir, "paper", PaperTemplate.ACM, PaperTemplate.IEEE, EmptyProgressIndicator())

    fun testTemplateMigrationSubmitsAnEditWorkspaceJobOnTheShadowCopy() {
        setRow(AgentRole.TEMPLATE_MIGRATION, engine = "fake")
        fake.behavior = { job, handle ->
            File(job.workspace, "main.tex").appendText("\n% reconciled by the agent\n")
            handle.complete(AgentResult(AgentStatus.SUCCEEDED, text = "Changed the preamble."))
        }
        val dir = scaffold(PaperTemplate.ACM)

        val result = migrate(dir)

        assertTrue(result.exceptionOrNull()?.toString(), result.isSuccess)
        val preview = result.getOrThrow()
        assertEquals("Changed the preamble.", preview.claudeSummary)
        val job = fake.submitted.single().first
        assertEquals(AgentRole.TEMPLATE_MIGRATION, job.role)
        assertEquals(AgentKind.AGENTIC, job.kind)
        assertEquals(PermissionProfile.EDIT_WORKSPACE, job.permissions.profile)
        assertEquals(preview.shadowManuscriptDir, job.workspace)
        assertEquals(300_000L, job.limits.timeoutMs)
        assertNull("the engine reads its own program setting", job.executable)
        assertEquals(PromptRef("template-migration.reconcile", 1), job.promptTemplate)
        assertTrue(job.prompt.startsWith("This LaTeX manuscript is being migrated to the ${PaperTemplate.IEEE.displayName} template.\n"))
        assertTrue(project.service<TemplateMigrationService>().contentCandidates(preview).any {
            it.path == "main.tex" && it.incomingContent!!.contains("% reconciled by the agent")
        })
        assertFalse("the real manuscript is untouched", File(dir, "paper/main.tex").readText().contains("% reconciled by the agent"))
        project.service<TemplateMigrationService>().discardMigration(preview)
    }

    fun testTemplateMigrationReportsHowTheAgentEnded() {
        setRow(AgentRole.TEMPLATE_MIGRATION, engine = "fake")
        val dir = scaffold(PaperTemplate.ACM)

        fake.behavior = { _, handle -> handle.complete(AgentResult(AgentStatus.TIMED_OUT)) }
        assertTrue(migrate(dir).getOrThrow().claudeSummary.startsWith("Claude Code timed out after 300000ms"))

        fake.behavior = { _, handle -> handle.complete(AgentResult(AgentStatus.FAILED, error = "no login")) }
        assertEquals("Claude Code did not finish: no login", migrate(dir).getOrThrow().claudeSummary)

        fake.behavior = { _, handle -> handle.complete(AgentResult(AgentStatus.SUCCEEDED, text = "  ")) }
        assertEquals("Claude Code finished with no summary text.", migrate(dir).getOrThrow().claudeSummary)
    }
}
