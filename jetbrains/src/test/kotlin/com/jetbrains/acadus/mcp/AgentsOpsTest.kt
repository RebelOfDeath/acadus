package com.jetbrains.acadus.mcp

import com.jetbrains.acadus.agents.AgentCapability
import com.jetbrains.acadus.agents.AgentJobRecord
import com.jetbrains.acadus.agents.AgentRole
import com.jetbrains.acadus.agents.AgentTestCase
import com.jetbrains.acadus.agents.EngineStatus
import java.io.File

/** What `acadus_agent_jobs` and `acadus_agent_engines` return, driven through the plain ops class. */
class AgentsOpsTest : AgentTestCase() {

    private lateinit var jobs: File

    override fun setUp() {
        super.setUp()
        jobs = kotlin.io.path.createTempDirectory("agent-jobs-read").toFile()
    }

    override fun tearDown() {
        try {
            jobs.deleteRecursively()
        } finally {
            super.tearDown()
        }
    }

    private fun ops() = AgentsOps(project, jobs)

    private fun toolFailure(block: () -> Unit): AcadusToolException =
        try {
            block()
            fail("expected a tool error")
            throw IllegalStateException()
        } catch (e: AcadusToolException) {
            e
        }

    private fun record(
        id: String, role: String = "rewrite", status: String = "succeeded", finished: String, error: String? = null,
        engine: String = "claude-cli", model: String? = "m"
    ) = AgentJobRecord.write(
        jobs,
        AgentJobRecord(
            id = id, role = role, kind = "completion", engine = engine, model = model, permissionProfile = "read-only",
            status = status, startedAt = "2026-10-31T10:00:00Z", finishedAt = finished, durationMs = 1_500, costUsd = 0.25,
            inputTokens = 10, outputTokens = 20, error = error
        )
    )

    fun testListsNewestFirstWithAllTheFields() {
        record("a", finished = "2026-10-31T10:00:02Z")
        record("b", role = "template-migration", status = "failed", finished = "2026-10-31T10:00:09Z", error = "The agent did not answer")
        record("c", finished = "2026-10-31T10:00:05Z")

        val report = ops().jobs(null, null, 20)

        assertEquals(listOf("b", "c", "a"), report.jobs.map { it.id })
        assertEquals(3, report.matching)
        assertEquals(0, report.unreadable)
        val first = report.jobs.first()
        assertEquals("template-migration", first.role)
        assertEquals("claude-cli", first.engine)
        assertEquals("m", first.model)
        assertEquals("failed", first.status)
        assertEquals(1_500L, first.durationMs)
        assertEquals(0.25, first.costUsd)
        assertEquals("The agent did not answer", first.error)
        assertEquals("read-only", first.permissionProfile)
    }

    fun testFiltersByRoleAndStatusAndAppliesTheLimitAfterMatching() {
        record("a", finished = "2026-10-31T10:00:01Z")
        record("b", status = "timed_out", finished = "2026-10-31T10:00:02Z")
        record("c", role = "template-migration", finished = "2026-10-31T10:00:03Z")
        record("d", status = "failed", finished = "2026-10-31T10:00:04Z")

        assertEquals(listOf("d", "b", "a"), ops().jobs("rewrite", null, 20).jobs.map { it.id })
        assertEquals(listOf("b"), ops().jobs(null, "timed-out", 20).jobs.map { it.id })
        assertEquals(listOf("b"), ops().jobs("rewrite", "TIMED_OUT", 20).jobs.map { it.id })
        val limited = ops().jobs("rewrite", null, 2)
        assertEquals(listOf("d", "b"), limited.jobs.map { it.id })
        assertEquals("matching counts before the limit", 3, limited.matching)
        assertTrue(ops().jobs("plan", null, 20).jobs.isEmpty())
    }

    fun testUnreadableAndForeignFilesAreCountedNotFatal() {
        record("a", finished = "2026-10-31T10:00:01Z")
        File(jobs, "broken.json").writeText("{ not json")
        File(jobs, "notes.txt").writeText("ignored")
        File(jobs, "partial.json.tmp").writeText("{}")

        val report = ops().jobs(null, null, 20)
        assertEquals(listOf("a"), report.jobs.map { it.id })
        assertEquals(1, report.unreadable)
    }

    fun testRecordsWithFieldsFromALaterVersionStillRead() {
        File(jobs, "x.json").writeText(
            """{"schema":"acadus-agent-job/2","id":"x","role":"rewrite","kind":"completion","engine":"e","permissionProfile":"read-only",""" +
                """"status":"succeeded","startedAt":"s","finishedAt":"2026-10-31T10:00:00Z","durationMs":1,"newField":true}"""
        )
        assertEquals(listOf("x"), ops().jobs(null, null, 5).jobs.map { it.id })
    }

    fun testNoRecordsYetIsAnEmptyList() {
        jobs.deleteRecursively()
        val report = ops().jobs(null, null, 20)
        assertTrue(report.jobs.isEmpty())
        assertEquals(0, report.matching)
    }

    fun testBadArgumentsAreToolErrors() {
        for (limit in listOf(0, -1, 201)) {
            val e = toolFailure { ops().jobs(null, null, limit) }
            assertTrue(e.message!!, e.message!!.contains("1 to 200"))
        }
        val e = toolFailure { ops().jobs(null, "done", 5) }
        assertTrue(e.message!!, e.message!!.contains("succeeded") && e.message!!.contains("invalid_output"))
    }

    fun testEnginesListsCapabilitiesAndRolesWithoutCheckingByDefault() {
        setRow(AgentRole.PLAN, engine = "fake", model = "plan-model")
        val report = ops().engines(check = false, only = null)

        val ids = report.engines.map { it.id }
        assertTrue(ids.toString(), ids.containsAll(listOf("claude-cli", "codex-cli", "openai-compatible", "fake")))
        assertTrue(report.engines.all { it.available == null && it.detail == null })
        val claude = report.engines.single { it.id == "claude-cli" }
        assertTrue(claude.capabilities.toString(), "claude code skills" in claude.capabilities && "agentic" in claude.capabilities)
        assertEquals(listOf("completion", "structured output"), report.engines.single { it.id == "openai-compatible" }.capabilities)
        assertEquals("fake", report.defaultEngine)
        val plan = report.roles.single { it.role == AgentRole.PLAN }
        assertEquals("fake", plan.engine)
        assertEquals("plan-model", plan.model)
        assertTrue(plan.engineInstalled)
        assertEquals(AgentRole.ALL, report.roles.map { it.role })
    }

    fun testCheckRunsTheEnginesOwnCheckAndReportsWhatItSays() {
        fake.status = EngineStatus(available = false, reason = "fake is down")
        val report = ops().engines(check = true, only = "fake")

        val only = report.engines.single()
        assertEquals("fake", only.id)
        assertEquals(false, only.available)
        assertEquals("fake is down", only.detail)
        assertTrue(AgentCapability.COMPLETION.name.lowercase() in only.capabilities)
    }

    fun testARoleOnAnEngineThatIsNotInstalledSaysSo() {
        setRow(AgentRole.IMPLEMENT, engine = "gone")
        val implement = ops().engines(false, null).roles.single { it.role == AgentRole.IMPLEMENT }
        assertEquals("gone", implement.engine)
        assertFalse(implement.engineInstalled)
    }

    fun testUnknownEngineFilterIsAToolError() {
        val e = toolFailure { ops().engines(true, "nope") }
        assertTrue(e.message!!, e.message!!.contains("nope") && e.message!!.contains("claude-cli"))
    }
}
