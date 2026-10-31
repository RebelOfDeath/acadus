package com.jetbrains.acadus.implementation

import com.jetbrains.acadus.adapters.kb.FakeAcadusKb
import com.jetbrains.acadus.agents.AgentKind
import com.jetbrains.acadus.agents.AgentOutput
import com.jetbrains.acadus.agents.AgentResult
import com.jetbrains.acadus.agents.AgentRole
import com.jetbrains.acadus.agents.AgentStatus
import com.jetbrains.acadus.agents.McpServerConfig
import com.jetbrains.acadus.agents.PermissionProfile
import com.jetbrains.acadus.settings.AcadusProjectSettings
import com.jetbrains.acadus.settings.AcadusSettings
import java.io.File

class ImplementationFlowTest : ImplementationTestCase() {

    private fun recordFile(wt: File, rec: ImplementationRecord) = ImplementationRecord.file(wt, rec.id)

    fun testEndToEndWritesTheRecordAtStartAndAtTheEndAndCommitsItOnTheBranch() {
        val plan = approvedPlan()
        val baseHead = git().head()!!
        var duringJob: ImplementationRecord? = null
        var duringFile: File? = null
        fake.behavior = { job, handle ->
            val wt = job.workspace!!
            val dir = File(wt, ".acadus/implementations")
            duringFile = dir.listFiles().single()
            duringJob = ImplementationRecord.read(duringFile!!)
            // The running record is already committed on the branch.
            assertTrue(git(wt).run("ls-files", "--error-unmatch", ".acadus/implementations/${duringFile!!.name}").ok)
            agentWork(wt, handle)
        }

        val outcome = impl.implement(plan.id)

        val running = duringJob!!
        assertEquals("running", running.state)
        assertNull(running.headCommit)
        assertNull(running.endedAt)
        assertEquals(baseHead, running.baseCommit)
        assertEquals(outcome.record.id, running.id)
        assertEquals(running.agent.jobId, fake.submitted.single().first.id)
        assertValidRecord(duringFile!!)

        val rec = outcome.record
        val wt = impl.worktreePath(plan.id)
        assertEquals(wt.canonicalPath, outcome.worktree.canonicalPath)
        assertTrue(outcome.done)
        assertEquals("done", rec.state)
        assertEquals("acadus/${plan.id}", rec.branch)
        assertEquals(listOf("probe"), rec.producers)
        assertEquals(listOf("manifest-valid", "producer-declares-tests", "smoke-run"), rec.checks.map { it.check })
        assertTrue(rec.checks.toString(), rec.checks.all { it.status == "passed" })
        assertEquals("probe-2026-10-31T10-00-00-001", rec.checks.last().message)
        assertTrue(fullCommit.matches(rec.baseCommit))
        assertTrue(fullCommit.matches(rec.headCommit!!))
        assertEquals("fake", rec.agent.engine)
        assertNotNull(rec.endedAt)
        assertEquals(running.createdAt, rec.createdAt)

        // The record on disk and on the branch is the final one, valid against acadus-exp's schema.
        assertValidRecord(recordFile(wt, rec))
        val onBranch = git().showFile("acadus/${plan.id}", ".acadus/implementations/${rec.id}.json")!!
        assertEquals(recordFile(wt, rec).readText(), onBranch)
        // head_commit is the agent's last commit; the record's own commit comes after it.
        val tip = git().resolve("acadus/${plan.id}")!!
        assertEquals(rec.headCommit, git().resolve("$tip~1"))
        assertEquals("Declare the probe producer", git(wt).run("log", "-1", "--format=%s", rec.headCommit!!).out.trim())
        assertTrue(git().isAncestor(rec.baseCommit, rec.headCommit!!))
        // The project checkout is untouched.
        assertEquals(baseHead, git().head())
        assertFalse(File(base, ".acadus/implementations").exists())
        assertEquals(listOf(wt.canonicalPath), smokeCalls.map { it.first.canonicalPath })
        assertEquals("probe", smokeCalls.single().second)
        assertEquals(mapOf("n" to "5"), smokeCalls.single().third.params)
    }

    fun testTheJobFollowsTheImplementContract() {
        val s = AcadusSettings.getInstance().state
        s.implementTimeoutMinutes = 7
        s.implementMaxCostUsd = 3.5
        s.implementMcpIde = false
        s.implementMcpExp = false
        val plan = approvedPlan()
        impl.implement(plan.id)

        val job = fake.submitted.single().first
        assertEquals(AgentRole.IMPLEMENT, job.role)
        assertEquals(AgentKind.AGENTIC, job.kind)
        assertEquals(PermissionProfile.EDIT_AND_RUN, job.permissions.profile)
        assertEquals(impl.worktreePath(plan.id).canonicalPath, job.workspace!!.canonicalPath)
        assertEquals(7 * 60_000L, job.limits.timeoutMs)
        assertEquals(3.5, job.limits.maxCostUsd)
        assertEquals("implement", job.promptTemplate!!.id)
        assertTrue(job.output is AgentOutput.JsonSchema)
        // The fake engine cannot deny tools by name, so acadus-kb is not offered, and the person is told.
        assertTrue(job.mcp.isEmpty())
        assertTrue(job.permissions.deniedTools.isEmpty())
        assertTrue(job.prompt, "Measure calibration with and without uncertainty." in job.prompt)
        assertTrue(job.systemPrompt!!, plan.id in job.systemPrompt!! && "acadus/${plan.id}" in job.systemPrompt!!)
        assertFalse("{{" in job.systemPrompt!!)
    }

    fun testAcadusKbIsReadOnlyForAnEngineThatCanDenyToolsByName() {
        setRow(AgentRole.IMPLEMENT, engine = "claude-cli")
        AcadusSettings.getInstance().state.implementMcpIde = false
        AcadusSettings.getInstance().state.implementMcpExp = false
        val prepared = impl.prepare(approvedPlan().id)
        val server = prepared.job.mcp.single() as McpServerConfig.Stdio
        assertEquals("acadus-kb", server.name)
        assertEquals(listOf("--kb", File(base, "literature").path, "serve", "mcp"), server.args)
        assertTrue("mcp__acadus-kb__idea_edit" in prepared.job.permissions.deniedTools)
        assertTrue("mcp__acadus-kb__result_record" in prepared.job.permissions.deniedTools)
        assertTrue(prepared.warnings.toString(), prepared.warnings.none { "acadus-kb" in it })
    }

    fun testAcadusKbIsWithheldFromAnEngineThatCannotDenyToolsAndTheWarningSaysWhy() {
        AcadusSettings.getInstance().state.implementMcpIde = false
        AcadusSettings.getInstance().state.implementMcpExp = false
        val o = impl.implement(approvedPlan().id)
        assertTrue(fake.submitted.single().first.mcp.isEmpty())
        assertTrue(o.warnings.toString(), o.warnings.single { "acadus-kb" in it }.contains("no read-only MCP mode"))
    }

    private fun useReadOnlyAcadusKb() {
        val readOnly = FakeAcadusKb(File(scratch, "kb-readonly").also { it.mkdirs() }, "2.0.0", readOnlyMcp = true)
        AcadusSettings.getInstance().state.acadusKbExecutablePath = readOnly.executable.path
        AcadusSettings.getInstance().state.implementMcpIde = false
        AcadusSettings.getInstance().state.implementMcpExp = false
    }

    private fun assertReadOnlyServerWithNothingDenied(engine: String) {
        useReadOnlyAcadusKb()
        if (engine != "fake") setRow(AgentRole.IMPLEMENT, engine = engine)
        val prepared = impl.prepare(approvedPlan().id)
        val server = prepared.job.mcp.single() as McpServerConfig.Stdio
        assertEquals(listOf("--kb", File(base, "literature").path, "serve", "mcp", "--read-only"), server.args)
        assertTrue(prepared.job.permissions.deniedTools.isEmpty())
        assertTrue(prepared.warnings.toString(), prepared.warnings.none { "acadus-kb" in it })
    }

    fun testAnAcadusKbWithAReadOnlyMcpModeIsGivenToClaudeCliWithNothingDenied() = assertReadOnlyServerWithNothingDenied("claude-cli")

    fun testAnAcadusKbWithAReadOnlyMcpModeIsGivenToAnEngineThatCannotDenyTools() = assertReadOnlyServerWithNothingDenied("fake")

    fun testAnOlderAcadusKbThatHasNoReadOnlyFlagFallsBackToTheDenyListWithTheWarning() {
        setRow(AgentRole.IMPLEMENT, engine = "claude-cli")
        AcadusSettings.getInstance().state.implementMcpIde = false
        AcadusSettings.getInstance().state.implementMcpExp = false
        val prepared = impl.prepare(approvedPlan().id)

        val server = prepared.job.mcp.single() as McpServerConfig.Stdio
        assertFalse("--read-only" in server.args)
        assertTrue("mcp__acadus-kb__idea_edit" in prepared.job.permissions.deniedTools)
    }

    fun testMcpServersFollowTheSettings() {
        val s = AcadusSettings.getInstance().state
        s.implementMcpKb = false
        s.implementMcpIde = false
        s.implementMcpExp = false
        impl.implement(approvedPlan().id)
        assertTrue(fake.submitted.single().first.mcp.isEmpty())
    }

    fun testEachCheckCanFail() {
        // The manifest does not parse.
        val plan = approvedPlan()
        fake.behavior = { job, h ->
            File(job.workspace!!, ".acadus/manifest.yaml").writeText("version: 1\nproducers:\n  - id: broken\n")
            git(job.workspace!!).add(".acadus/manifest.yaml")
            git(job.workspace!!).commit("Break the manifest")
            h.complete(AgentResult(AgentStatus.SUCCEEDED, text = summaryJson))
        }
        val bad = impl.implement(plan.id)
        assertEquals("failed", bad.record.state)
        val byName = bad.record.checks.associateBy { it.check }
        assertEquals("failed", byName["manifest-valid"]!!.status)
        assertTrue(byName["manifest-valid"]!!.message!!, "script" in byName["manifest-valid"]!!.message!!)
        assertEquals("skipped", byName["smoke-run"]!!.status)
        assertTrue(smokeCalls.isEmpty())
        assertValidRecord(recordFile(bad.worktree, bad.record))
    }

    fun testAProducerWithoutTestsFailsTheTestsCheck() {
        val plan = approvedPlan()
        fake.behavior = { job, h -> agentWork(job.workspace!!, h, tests = false) }
        val o = impl.implement(plan.id)
        val c = o.record.checks.associateBy { it.check }
        assertEquals("passed", c["manifest-valid"]!!.status)
        assertEquals("failed", c["producer-declares-tests"]!!.status)
        assertTrue(c["producer-declares-tests"]!!.message!!, "probe" in c["producer-declares-tests"]!!.message!!)
        assertEquals("passed", c["smoke-run"]!!.status)
        assertEquals("failed", o.record.state)
        assertEquals(listOf("probe"), o.record.producers)
    }

    fun testATestsDeclarationForAnotherVersionDoesNotCount() {
        val plan = approvedPlan()
        fake.behavior = { job, h ->
            agentWork(job.workspace!!, h, summary = summaryJson)
        }
        // The plan tests version 2; ask for version 3 in the plan on disk.
        plans.write(plan.copy(idea = plan.idea.copy(version = 3)))
        git().commitFiles("Plan for version 3", ".acadus/plans/${plan.id}.md")
        val o = impl.implement(plan.id)
        assertEquals("failed", o.record.checks.single { it.check == "producer-declares-tests" }.status)
    }

    fun testAnUnchangedManifestHasNoProducersAndFails() {
        val plan = approvedPlan(smokeProducer = "existing")
        fake.behavior = { job, h ->
            File(job.workspace!!, "notes.txt").writeText("nothing to declare\n")
            git(job.workspace!!).add("notes.txt")
            git(job.workspace!!).commit("Add notes")
            h.complete(AgentResult(AgentStatus.SUCCEEDED, text = summaryJson))
        }
        val o = impl.implement(plan.id)
        assertEquals(emptyList<String>(), o.record.producers)
        val c = o.record.checks.associateBy { it.check }
        assertEquals("failed", c["producer-declares-tests"]!!.status)
        assertTrue(c["producer-declares-tests"]!!.message!!, "no added or changed producer" in c["producer-declares-tests"]!!.message!!)
        assertEquals("failed", o.record.state)
        assertValidRecord(recordFile(o.worktree, o.record))
    }

    fun testASmokeProducerMissingFromTheManifestFailsWhenNothingElseCanStandInForIt() {
        val plan = approvedPlan(smokeProducer = "ghost")
        fake.behavior = { job, h ->
            File(job.workspace!!, "notes.txt").writeText("no producer\n")
            git(job.workspace!!).add("notes.txt")
            git(job.workspace!!).commit("Add notes")
            h.complete(AgentResult(AgentStatus.SUCCEEDED, text = summaryJson))
        }
        val o = impl.implement(plan.id)
        val smokeCheck = o.record.checks.single { it.check == "smoke-run" }
        assertEquals("failed", smokeCheck.status)
        assertTrue(smokeCheck.message!!, "ghost" in smokeCheck.message!!)
        assertTrue(smokeCalls.isEmpty())
    }

    fun testARenamedProducerIsRunWhenItIsTheOnlyOneAddedOrChanged() {
        val plan = approvedPlan(smokeProducer = "ghost")
        val o = impl.implement(plan.id)
        assertEquals("probe", smokeCalls.single().second)
        val c = o.record.checks.single { it.check == "smoke-run" }
        assertEquals("passed", c.status)
        assertTrue(c.message!!, c.message!!.startsWith("probe-2026") && "the plan named 'ghost'" in c.message!!)
    }

    fun testAFailingSmokeRunIsRecordedWithItsReason() {
        smoke = { SmokeResult(false, "probe-1", "run probe-1: exit code 2") }
        val o = impl.implement(approvedPlan().id)
        val c = o.record.checks.single { it.check == "smoke-run" }
        assertEquals("failed", c.status)
        assertEquals("run probe-1: exit code 2", c.message)
        assertEquals("failed", o.record.state)
        assertNotNull(o.record.headCommit)
        assertValidRecord(recordFile(o.worktree, o.record))
    }

    fun testASmokeRunnerThatThrowsFailsTheCheck() {
        smoke = { throw IllegalStateException("boom") }
        val o = impl.implement(approvedPlan().id)
        val c = o.record.checks.single { it.check == "smoke-run" }
        assertEquals("failed", c.status)
        assertTrue(c.message!!, "boom" in c.message!!)
    }

    fun testCancellingMarksTheRecordAbandoned() {
        val plan = approvedPlan()
        fake.behavior = { job, h ->
            File(job.workspace!!, "partial.txt").writeText("half done\n")
            h.complete(AgentResult(AgentStatus.CANCELLED, error = "cancelled"))
        }
        val o = impl.implement(plan.id)
        assertEquals("abandoned", o.record.state)
        assertNotNull(o.record.endedAt)
        assertTrue(o.record.checks.isEmpty())
        assertTrue(smokeCalls.isEmpty())
        assertValidRecord(recordFile(o.worktree, o.record))
        val committed = git().showFile("acadus/${plan.id}", ".acadus/implementations/${o.record.id}.json")!!
        assertTrue(committed, "\"state\": \"abandoned\"" in committed)
    }

    fun testAFailedOrTimedOutJobEndsFailedWithTheSmokeRunSkipped() {
        for (status in listOf(AgentStatus.FAILED, AgentStatus.TIMED_OUT)) {
            val plan = approvedPlan(commit = false).let {
                val id = "plan-trust-probe-" + (if (status == AgentStatus.FAILED) "aaaaaa" else "bbbbbb")
                it.copy(id = id).also { p -> plans.write(p); git().commitFiles("Add plan $id", ".acadus/plans/$id.md") }
            }
            fake.behavior = { _, h -> h.complete(AgentResult(status, error = "it stopped")) }
            val o = impl.implement(plan.id)
            assertEquals(status.name, "failed", o.record.state)
            assertEquals(status.name, "skipped", o.record.checks.single { it.check == "smoke-run" }.status)
            assertNotNull(o.record.endedAt)
            assertValidRecord(recordFile(o.worktree, o.record))
        }
        assertTrue(smokeCalls.isEmpty())
    }

    fun testAnInvalidSummaryDoesNotFailGoodWork() {
        fake.reply("I did the work, no JSON here")
        fake.behavior = { job, h -> agentWork(job.workspace!!, h, summary = "plain words, no JSON") }
        val o = impl.implement(approvedPlan().id)
        assertEquals("done", o.record.state)
        assertNull(o.summary)
    }

    fun testUncommittedWorkIsCommittedBeforeTheChecks() {
        val plan = approvedPlan()
        fake.behavior = { job, h ->
            val wt = job.workspace!!
            File(wt, "scripts").mkdirs()
            File(wt, "scripts/probe.py").writeText("print('probe')\n")
            File(wt, ".acadus/manifest.yaml").writeText(manifestWithProbe())
            h.complete(AgentResult(AgentStatus.SUCCEEDED, text = summaryJson))
        }
        val o = impl.implement(plan.id)
        assertEquals("done", o.record.state)
        assertTrue(git(o.worktree).dirtyPaths().isEmpty())
        assertTrue(git(o.worktree).run("log", "--format=%s").out.contains("Commit the remaining changes of implementation ${o.record.id}"))
    }

    fun testCommitsCarryNoAttribution() {
        val o = impl.implement(approvedPlan().id)
        val log = git(o.worktree).run("log", "--format=%B", "${o.record.baseCommit}..HEAD").out
        assertFalse(log, log.contains("Co-Authored-By", ignoreCase = true) || log.contains("Generated with", ignoreCase = true) || log.contains("Claude"))
    }

    // Edge cases of starting.

    fun testOnlyAnApprovedPlanIsImplemented() {
        val plan = approvedPlan().copy(status = PlanStatus.DRAFT)
        plans.write(plan)
        val e = refused { impl.prepare(plan.id) }
        assertTrue(e.message, "approved" in e.message!!)
        assertTrue(fake.submitted.isEmpty())
    }

    fun testAnUncommittedPlanIsRefusedUnlessAcadusMayCommitIt() {
        val plan = approvedPlan(commit = false)
        val e = refused { impl.prepare(plan.id) }
        assertTrue(e.message, "not committed" in e.message!!)
        assertFalse(git().branchExists("acadus/${plan.id}"))
        val prepared = impl.prepare(plan.id, commitPlan = true)
        assertTrue(File(prepared.worktree, ".acadus/plans/${plan.id}.md").isFile)
        assertEquals("Add plan ${plan.id}", git().run("log", "--format=%s", "-n", "1", prepared.record.baseCommit).out.trim())
    }

    fun testADirtyProjectIsAWarningNotARefusal() {
        val plan = approvedPlan()
        File(base, "scratch.txt").writeText("uncommitted\n")
        val o = impl.implement(plan.id)
        assertTrue(o.warnings.toString(), o.warnings.any { it.contains("uncommitted") })
        assertTrue(o.done)
        assertFalse(File(o.worktree, "scratch.txt").exists())
    }

    fun testAnExistingBranchIsRefused() {
        val plan = approvedPlan()
        git().run("branch", "acadus/${plan.id}")
        val e = refused { impl.prepare(plan.id) }
        assertTrue(e.message, "already exists" in e.message!!)
        assertTrue(fake.submitted.isEmpty())
    }

    fun testAMissingWorktreeFolderIsCreated() {
        val nested = File(scratch, "does/not/exist/yet")
        AcadusProjectSettings.getInstance(project).state.implementationWorktreeRoot = nested.path
        val plan = approvedPlan()
        val o = impl.implement(plan.id)
        assertTrue(File(nested, plan.id).isDirectory)
        assertTrue(o.done)
    }

    fun testAWorktreeFolderInsideTheProjectIsRefused() {
        AcadusProjectSettings.getInstance(project).state.implementationWorktreeRoot = File(base, "wt").path
        val e = refused { impl.prepare(approvedPlan().id) }
        assertTrue(e.message, "inside the project" in e.message!!)
    }

    fun testTheDefaultWorktreeFolderIsBesideTheProject() {
        AcadusProjectSettings.getInstance(project).state.implementationWorktreeRoot = ""
        val root = impl.worktreeRoot()
        assertEquals(".acadus-worktrees", root.parentFile.name)
        assertEquals(base.canonicalFile.name, root.name)
        assertEquals(base.canonicalFile.parentFile, root.parentFile.parentFile)
    }

    fun testAProjectWithoutCommitsIsRefused() {
        val plan = approvedPlan(commit = false)
        File(base, ".git").deleteRecursively()
        ProcessBuilder("git", "init", "-q").directory(base).start().waitFor()
        val e = refused { impl.prepare(plan.id) }
        assertTrue(e.message, "no commits" in e.message!!)
    }

    fun testAProjectOutsideGitIsRefused() {
        val plan = approvedPlan(commit = false)
        File(base, ".git").deleteRecursively()
        val e = refused { impl.prepare(plan.id) }
        assertTrue(e.message, "git repository" in e.message!!)
    }

    fun testAnUnavailableEngineEndsTheImplementationFailedAndSaysWhy() {
        fake.behavior = { _, h -> h.complete(AgentResult(AgentStatus.FAILED, error = "no login", engineUnavailable = true)) }
        val o = impl.implement(approvedPlan().id)
        assertEquals("failed", o.record.state)
        assertTrue(o.agent.error!!, "not available" in o.agent.error!!)
    }

    fun testMergeDetectionAndReview() {
        val plan = approvedPlan()
        val o = impl.implement(plan.id)
        assertFalse(impl.isMerged(plan.id))
        val files = com.jetbrains.acadus.ui.implementation.ReviewDiff.requests(project, base, o.record.baseCommit, git().resolve("acadus/${plan.id}")!!)
        assertEquals(listOf(".acadus/manifest.yaml", "scripts/probe.py"), files.map { it.title!! }.sorted())

        val merge = git().run("-c", "user.useConfigOnly=false", "merge", "--no-ff", "-m", "Merge the probe", "acadus/${plan.id}")
        assertTrue(merge.err + merge.out, merge.ok)
        assertTrue(impl.isMerged(plan.id))
        assertEquals(PlanStatus.IMPLEMENTED, plans.setStatus(plan.id, PlanStatus.IMPLEMENTED).status)
    }

    fun testFindRecordSeesTheNewestRecordOfAPlan() {
        val plan = approvedPlan()
        val o = impl.implement(plan.id)
        val (found, dir) = impl.findRecord(plan.id)!!
        assertEquals(o.record, found)
        assertEquals(o.worktree.canonicalPath, dir.canonicalPath)
        assertNull(impl.findRecord("plan-other-abcdef"))
    }

    fun testSchemaCheckCatchesAnInvalidRecord() {
        val o = impl.implement(approvedPlan().id)
        val bad = o.record.copy(headCommit = null)
        val dir = File(scratch, "bad")
        val f = ImplementationRecord.write(dir, bad)
        val errors = SchemaCheck.implementationRecord().validate(kotlinx.serialization.json.Json.parseToJsonElement(f.readText()))
        assertTrue(errors.toString(), errors.isNotEmpty())
        val short = ImplementationRecord.write(dir, o.record.copy(baseCommit = o.record.baseCommit.take(10)))
        assertTrue(SchemaCheck.implementationRecord().validate(kotlinx.serialization.json.Json.parseToJsonElement(short.readText())).isNotEmpty())
    }
}
