package io.acadus.agents

import com.intellij.openapi.progress.util.ProgressIndicatorBase
import io.acadus.agents.claudecli.ClaudeCliEngine
import java.io.File

/**
 * The claude-cli engine against a stand-in `claude` script, so the whole path (process, envelope
 * parsing, usage, failures, timeout, cancellation) runs without a real Claude Code or any usage.
 */
class ClaudeCliEngineTest : AgentTestCase() {

    private val scripts = mutableListOf<File>()

    override fun setUp() {
        super.setUp()
        setRow(AgentRole.REWRITE, engine = ClaudeCliEngine.ID)
        setRow(AgentRole.TEMPLATE_MIGRATION, engine = ClaudeCliEngine.ID)
    }

    override fun tearDown() {
        try {
            scripts.forEach { it.delete() }
        } finally {
            super.tearDown()
        }
    }

    private fun script(body: String): String {
        val file = File.createTempFile("fake-claude", ".sh")
        file.writeText("#!/bin/sh\n$body\n")
        file.setExecutable(true)
        scripts += file
        return file.absolutePath
    }

    private fun job(executable: String, timeoutMs: Long? = null) = AgentJob(
        role = AgentRole.REWRITE, kind = AgentKind.COMPLETION, prompt = "hi", executable = executable,
        limits = AgentLimits(timeoutMs = timeoutMs)
    )

    fun testTheEngineIsRegisteredWithClaudeCodeSkills() {
        val engine = AgentEngines.find(ClaudeCliEngine.ID)!!
        assertTrue(AgentCapability.CLAUDE_CODE_SKILLS in engine.capabilities)
        assertTrue(AgentCapability.AGENTIC in engine.capabilities)
        assertTrue(AgentCapability.COMPLETION in engine.capabilities)
        assertTrue(AgentCapability.MCP in engine.capabilities)
    }

    fun testSuccessReturnsTextAndUsageAndEmitsEvents() {
        val exe = script("""echo '{"is_error":false,"result":"Rewritten.","total_cost_usd":0.02,"num_turns":1,"usage":{"input_tokens":7,"output_tokens":9,"cache_read_input_tokens":500,"cache_creation_input_tokens":60}}'""")
        val engine = AgentEngines.find(ClaudeCliEngine.ID)!!
        val handle = engine.submit(job(exe), null)
        val events = mutableListOf<AgentEvent>()
        val result = handle.await(null, 20_000)
        handle.addListener { events += it }

        assertEquals(result.error, AgentStatus.SUCCEEDED, result.status)
        assertEquals("Rewritten.", result.text)
        assertEquals(
            AgentUsage(inputTokens = 7, outputTokens = 9, cacheReadTokens = 500, cacheCreationTokens = 60, costUsd = 0.02, turns = 1),
            result.usage
        )
        assertTrue(events.contains(AgentEvent.Text("Rewritten.")))
        assertTrue(events.any { it is AgentEvent.UsageUpdate })
    }

    fun testTheAnswerToASchemaComesFromStructuredOutput() {
        val exe = script("""echo '{"result":"done","structured_output":{"findings":[]}}'""")

        val result = agents.run(job(exe).copy(output = AgentOutput.JsonSchema("{\"type\":\"object\"}")))

        assertEquals(result.error, AgentStatus.SUCCEEDED, result.status)
        assertEquals("{\"findings\":[]}", result.text)
    }

    /** A `claude` that refuses the isolation flags as an older one does, and logs each call. */
    private fun oldClaude(log: File, delay: String = "0") = script(
        """echo "${'$'}*" >> ${log.absolutePath}
for a in "${'$'}@"; do case "${'$'}a" in --safe-mode|--bare) sleep $delay; echo "error: unknown option '--safe-mode'" >&2; exit 1;; esac; done
echo '{"result":"ok"}'"""
    )

    fun testAClaudeWithoutTheLeanFlagsIsCalledWithoutThemAndRemembered() {
        val log = File.createTempFile("calls", ".log").also { scripts += it }
        val exe = oldClaude(log)
        val asked = job(exe).copy(prompt = "--effort", effort = "low")

        repeat(2) { assertEquals(AgentStatus.SUCCEEDED, agents.run(asked).status) }

        val calls = log.readLines()
        assertEquals(3, calls.size)
        assertEquals(calls[1], calls[2])
        assertTrue(calls[1], calls[1].startsWith("-p --effort --output-format"))
        assertEquals(1, Regex("--effort").findAll(calls[1]).count())
        assertFalse("--max-turns" !in calls[1])
    }

    fun testCallsThatStartedTogetherAreAllMadeAgain() {
        val log = File.createTempFile("calls", ".log").also { scripts += it }
        val exe = oldClaude(log, delay = "1")
        val engine = AgentEngines.find(ClaudeCliEngine.ID)!!

        val handles = List(3) { engine.submit(job(exe), null) }

        handles.forEach { assertEquals(AgentStatus.SUCCEEDED, it.await(null, 30_000).status) }
    }

    fun testRunThroughTheServiceWritesARecordWithUsage() {
        val exe = script("""echo '{"result":"ok","total_cost_usd":0.5,"usage":{"input_tokens":1,"output_tokens":2}}'""")
        val result = agents.run(job(exe))
        assertEquals(AgentStatus.SUCCEEDED, result.status)
        val record = recordsDir.listFiles()!!.single().readText()
        assertTrue(record, record.contains("\"engine\": \"claude-cli\"") && record.contains("\"costUsd\": 0.5"))
    }

    fun testErrorEnvelopeIsAFailureWithTheModelsMessage() {
        val exe = script("""echo '{"is_error":true,"result":"Not logged in"}'; exit 1""")
        val result = agents.run(job(exe))
        assertEquals(AgentStatus.FAILED, result.status)
        assertEquals("Not logged in", result.error)
        assertFalse(result.engineUnavailable)
    }

    fun testNonZeroExitWithoutEnvelopeIsAFailureWithStderr() {
        val exe = script("echo 'it broke' >&2; exit 3")
        val result = agents.run(job(exe))
        assertEquals(AgentStatus.FAILED, result.status)
        assertTrue(result.error!!, result.error!!.contains("exited 3") && result.error!!.contains("it broke"))
    }

    fun testUnparseableOutputIsAFailure() {
        val exe = script("echo 'not json'")
        val result = agents.run(job(exe))
        assertEquals(AgentStatus.FAILED, result.status)
        assertTrue(result.error!!, result.error!!.contains("could not parse"))
    }

    fun testProgramThatCannotStartIsEngineUnavailableNamingTheEngine() {
        val result = agents.run(job("/nonexistent/acadus-test/claude"))
        assertEquals(AgentStatus.FAILED, result.status)
        assertTrue(result.engineUnavailable)
        assertTrue(result.error!!, result.error!!.contains("claude-cli") && result.error!!.contains("Settings > Tools > Acadus > Agents"))
    }

    fun testTimeoutKillsTheProcess() {
        // See CodexCliEngineTest.testTimeoutKillsTheProcess: record the pid, then poll for the process to be gone.
        val pidFile = File.createTempFile("pid", ".txt")
        val exe = script("echo \$\$ > ${pidFile.absolutePath}; exec sleep 300")
        try {
            val result = agents.run(job(exe, timeoutMs = 5_000))
            assertEquals(AgentStatus.TIMED_OUT, result.status)
            waitUntil("the script to have written its pid") { pidFile.readText().isNotBlank() }
            val pid = pidFile.readText().trim().toLong()
            waitUntil("process $pid to be killed") { !processAlive(pid) }
        } finally {
            pidFile.delete()
        }
    }

    fun testCancellingTheIndicatorKillsTheProcess() {
        val exe = script("exec sleep 300")
        val indicator = ProgressIndicatorBase()
        Thread { Thread.sleep(300); indicator.cancel() }.start()
        val started = System.nanoTime()
        val result = agents.run(job(exe), indicator)
        assertEquals(AgentStatus.CANCELLED, result.status)
        assertTrue("cancel must not wait for the process", (System.nanoTime() - started) / 1_000_000 < 120_000)
    }

    fun testCheckReportsMissingProgram() {
        val status = AgentEngines.check(ClaudeCliEngine.ID, "/nonexistent/acadus-test/claude")
        assertFalse(status.available)
        assertTrue(status.detail, status.detail.contains("not found"))
        assertEquals(status.reason, status.detail)
    }

    fun testCheckPassesWithAWorkingProgram() {
        val exe = script("""if [ "${'$'}1" = "--version" ]; then echo '9.9.9 (Claude Code)'; else echo '{"result":"OK"}'; fi""")
        val status = AgentEngines.check(ClaudeCliEngine.ID, exe)
        assertTrue(status.detail, status.available)
        assertEquals("9.9.9 (Claude Code)", status.version)
        assertNull(status.reason)
        assertEquals("9.9.9 (Claude Code), and a headless call succeeded", status.detail)
    }

    fun testCheckReportsAProbeThatReturnsAnError() {
        val exe = script("""if [ "${'$'}1" = "--version" ]; then echo '9.9.9'; else echo '{"is_error":true,"result":"Please log in"}'; fi""")
        val status = AgentEngines.check(ClaudeCliEngine.ID, exe)
        assertFalse(status.available)
        assertTrue(status.detail, status.detail.contains("Please log in"))
    }

    fun testCheckOfAnUnknownEngineSaysSo() {
        val status = AgentEngines.check("nope")
        assertFalse(status.available)
        assertTrue(status.detail, status.detail.contains("nope"))
    }
}
