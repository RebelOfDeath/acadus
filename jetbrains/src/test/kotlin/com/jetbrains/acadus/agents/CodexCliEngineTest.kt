package com.jetbrains.acadus.agents

import com.intellij.openapi.progress.util.ProgressIndicatorBase
import com.jetbrains.acadus.agents.codexcli.CodexCliEngine
import java.io.File

/**
 * The codex-cli engine against a stand-in `codex` script, so the whole path (process, stdin, JSONL
 * events, usage, failures, timeout, cancellation) runs without a real Codex or any usage.
 */
class CodexCliEngineTest : AgentTestCase() {

    private val scripts = mutableListOf<File>()

    override fun setUp() {
        super.setUp()
        setRow(AgentRole.REWRITE, engine = CodexCliEngine.ID)
        setRow(AgentRole.IMPLEMENT, engine = CodexCliEngine.ID)
        setRow(AgentRole.CITATION_CHECK, engine = CodexCliEngine.ID)
    }

    override fun tearDown() {
        try {
            scripts.forEach { it.deleteRecursively() }
        } finally {
            super.tearDown()
        }
    }

    private fun script(body: String): String {
        val file = File.createTempFile("fake-codex", ".sh")
        file.writeText("#!/bin/sh\n$body\n")
        file.setExecutable(true)
        scripts += file
        return file.absolutePath
    }

    private fun workspace(): File = kotlin.io.path.createTempDirectory("codex-ws").toFile().also { scripts += it }

    private fun scratchFile(): File = File.createTempFile("codex-capture", ".txt").also { scripts += it }

    private fun completion(exe: String, timeoutMs: Long? = null) = AgentJob(
        role = AgentRole.REWRITE, kind = AgentKind.COMPLETION, prompt = "hi", systemPrompt = "SYS", executable = exe,
        limits = AgentLimits(timeoutMs = timeoutMs)
    )

    private val happyEvents = listOf(
        """{"type":"thread.started","thread_id":"t1"}""",
        """{"type":"turn.started"}""",
        """{"type":"item.started","item":{"id":"i1","type":"command_execution","command":"ls","status":"in_progress"}}""",
        """{"type":"item.completed","item":{"id":"i1","type":"command_execution","command":"ls","status":"completed"}}""",
        """{"type":"item.completed","item":{"id":"i2","type":"file_change","changes":[{"path":"main.tex","kind":"update"}],"status":"completed"}}""",
        """{"type":"item.completed","item":{"id":"i3","type":"mcp_tool_call","server":"kb","tool":"search","status":"completed"}}""",
        """{"type":"item.completed","item":{"id":"i4","type":"agent_message","text":"Done."}}""",
        """{"type":"turn.completed","usage":{"input_tokens":100,"cached_input_tokens":40,"output_tokens":9,"reasoning_output_tokens":2}}"""
    )

    private fun printing(lines: List<String>) = lines.joinToString("\n") { "echo '$it'" }

    fun testTheEngineIsRegisteredWithItsCapabilities() {
        val engine = AgentEngines.find(CodexCliEngine.ID)!!
        assertEquals(
            setOf(AgentCapability.COMPLETION, AgentCapability.AGENTIC, AgentCapability.MCP, AgentCapability.STREAMING),
            engine.capabilities
        )
    }

    fun testSuccessReturnsLastMessageUsageFilesAndEvents() {
        val exe = script("cat > /dev/null\n" + printing(happyEvents))
        val engine = AgentEngines.find(CodexCliEngine.ID)!!
        val job = AgentJob(role = AgentRole.IMPLEMENT, kind = AgentKind.AGENTIC, prompt = "p", executable = exe, workspace = workspace())
        val handle = engine.submit(job, null)
        val result = handle.await(null, 20_000)
        val events = mutableListOf<AgentEvent>()
        handle.addListener { events += it }

        assertEquals(result.error, AgentStatus.SUCCEEDED, result.status)
        assertEquals("Done.", result.text)
        assertEquals(AgentUsage(inputTokens = 60, outputTokens = 9), result.usage)
        assertEquals(listOf("main.tex"), result.changedFiles)
        assertEquals(1, events.count { it is AgentEvent.ToolCall && it.tool == "shell" })
        assertTrue(events.contains(AgentEvent.ToolCall("kb.search", "")))
        assertTrue(events.contains(AgentEvent.FileChange("main.tex")))
        assertTrue(events.contains(AgentEvent.Text("Done.")))
        assertTrue(events.any { it is AgentEvent.UsageUpdate })
    }

    fun testThePromptArrivesOnStdinAndTheFlagsOnTheCommandLine() {
        val args = scratchFile()
        val stdin = scratchFile()
        val exe = script("""echo "${'$'}@" > ${args.absolutePath}
cat > ${stdin.absolutePath}
echo '{"type":"item.completed","item":{"id":"a","type":"agent_message","text":"ok"}}'
echo '{"type":"turn.completed","usage":{"input_tokens":1,"output_tokens":1}}'""")
        val result = agents.run(completion(exe).copy(model = "m1"))

        assertEquals(result.error, AgentStatus.SUCCEEDED, result.status)
        assertEquals("SYS\n\nhi", stdin.readText())
        val line = args.readText().trim()
        assertTrue(line, line.startsWith("exec --json --ephemeral --skip-git-repo-check --color never --sandbox read-only -C "))
        assertTrue(line, line.contains("--model m1") && line.endsWith(" -"))
        assertFalse("the prompt is not an argument", line.contains("hi"))
    }

    fun testACompletionJobRunsInAnEmptyScratchDirectoryThatIsRemoved() {
        val where = scratchFile()
        val exe = script("""pwd > ${where.absolutePath}
cat > /dev/null
echo '{"type":"item.completed","item":{"id":"a","type":"agent_message","text":"ok"}}'
echo '{"type":"turn.completed","usage":{}}'""")
        assertEquals(AgentStatus.SUCCEEDED, agents.run(completion(exe)).status)
        val dir = File(where.readText().trim())
        assertTrue(dir.path, dir.name.startsWith("acadus-codex-"))
        assertFalse("the scratch directory is deleted when the job ends", dir.exists())
    }

    fun testAnAgenticJobRunsInItsWorkspace() {
        val where = scratchFile()
        val workspace = workspace()
        val exe = script("""pwd > ${where.absolutePath}
cat > /dev/null
echo '{"type":"item.completed","item":{"id":"a","type":"agent_message","text":"ok"}}'
echo '{"type":"turn.completed","usage":{}}'""")
        val job = AgentJob(role = AgentRole.IMPLEMENT, kind = AgentKind.AGENTIC, prompt = "p", executable = exe, workspace = workspace)
        assertEquals(AgentStatus.SUCCEEDED, agents.run(job).status)
        assertEquals(workspace.canonicalPath, File(where.readText().trim()).canonicalPath)
    }

    fun testSchemaJobGetsTheInstructionAndTheLayerParsesTheReply() {
        val stdin = scratchFile()
        val exe = script("""cat > ${stdin.absolutePath}
echo '{"type":"item.completed","item":{"id":"a","type":"agent_message","text":"{\"a\": 4}"}}'
echo '{"type":"turn.completed","usage":{}}'""")
        val job = completion(exe).copy(output = AgentOutput.JsonSchema("""{"type":"object","required":["a"]}"""))
        val result = agents.run(job)
        assertTrue(stdin.readText().contains("satisfies this JSON Schema"))
        assertEquals(result.error, AgentStatus.SUCCEEDED, result.status)
        assertEquals("4", (result.parsed as kotlinx.serialization.json.JsonObject)["a"].toString())
    }

    fun testLinesThatAreNotJsonAndEventsSplitAcrossReadsAreHandled() {
        val exe = script("""cat > /dev/null
echo 'WARNING: something on stdout'
printf '{"type":"item.completed","item":{"id":"a","type":"agent_'
printf 'message","text":"split ok"}}\n'
printf '{"type":"turn.completed","usage":{"input_tokens":2,"output_tokens":3}}'""")
        val result = agents.run(completion(exe))
        assertEquals(result.error, AgentStatus.SUCCEEDED, result.status)
        assertEquals("split ok", result.text)
        assertEquals(3L, result.usage?.outputTokens)
    }

    fun testTurnFailedReportsTheUnwrappedApiError() {
        val exe = script("""cat > /dev/null
echo '{"type":"turn.failed","error":{"message":"{\"error\":{\"code\":\"rate_limit\",\"message\":\"slow down\"}}"}}'
exit 1""")
        val result = agents.run(completion(exe))
        assertEquals(AgentStatus.FAILED, result.status)
        assertTrue(result.error!!, result.error!!.contains("rate_limit: slow down") && result.error!!.contains("exit 1"))
        assertFalse(result.engineUnavailable)
    }

    fun testALoginProblemIsEngineUnavailable() {
        val exe = script("""cat > /dev/null
echo '{"type":"error","message":"401 Unauthorized: not logged in"}'
exit 1""")
        val result = agents.run(completion(exe))
        assertEquals(AgentStatus.FAILED, result.status)
        assertTrue(result.engineUnavailable)
        assertTrue(result.error!!, result.error!!.contains("codex-cli") && result.error!!.contains("Settings > Tools > Acadus > Agents"))
    }

    fun testNonZeroExitWithoutEventsFailsWithStderr() {
        val exe = script("cat > /dev/null; echo 'it broke' >&2; exit 3")
        val result = agents.run(completion(exe))
        assertEquals(AgentStatus.FAILED, result.status)
        assertTrue(result.error!!, result.error!!.contains("exit 3") && result.error!!.contains("it broke"))
    }

    fun testExitZeroWithoutAnyReplyIsAFailure() {
        val exe = script("cat > /dev/null; echo '{\"type\":\"thread.started\",\"thread_id\":\"t\"}'")
        val result = agents.run(completion(exe))
        assertEquals(AgentStatus.FAILED, result.status)
        assertTrue(result.error!!, result.error!!.contains("no result"))
    }

    fun testProgramThatCannotStartIsEngineUnavailableNamingTheEngine() {
        val result = agents.run(completion("/nonexistent/acadus-test/codex"))
        assertEquals(AgentStatus.FAILED, result.status)
        assertTrue(result.engineUnavailable)
        assertTrue(result.error!!, result.error!!.contains("codex-cli"))
    }

    fun testProgramThatIgnoresItsInputStillEnds() {
        // Writing a long prompt to a program that exited must not hang or throw.
        val exe = script("""echo '{"type":"item.completed","item":{"id":"a","type":"agent_message","text":"ok"}}'
echo '{"type":"turn.completed","usage":{}}'""")
        val result = agents.run(completion(exe).copy(prompt = "x".repeat(2_000_000)))
        assertEquals(result.error, AgentStatus.SUCCEEDED, result.status)
    }

    fun testTimeoutKillsTheProcess() {
        // The script records its pid and then waits far longer than the test does. The job's timeout is
        // generous enough for the process to start; what the test checks is that the process is gone
        // afterwards, polled with a deadline, not that it happened within a window.
        val pidFile = File.createTempFile("pid", ".txt").also { scripts += it }
        val exe = script("echo \$\$ > ${pidFile.absolutePath}; cat > /dev/null; exec sleep 300")
        val result = agents.run(completion(exe, timeoutMs = 5_000))
        assertEquals(AgentStatus.TIMED_OUT, result.status)
        waitUntil("the script to have written its pid") { pidFile.readText().isNotBlank() }
        val pid = pidFile.readText().trim().toLong()
        waitUntil("process $pid to be killed") { !processAlive(pid) }
    }

    fun testCancellingTheIndicatorKillsTheProcess() {
        val exe = script("cat > /dev/null; exec sleep 300")
        val indicator = ProgressIndicatorBase()
        Thread { Thread.sleep(300); indicator.cancel() }.start()
        val started = System.nanoTime()
        val result = agents.run(completion(exe), indicator)
        assertEquals(AgentStatus.CANCELLED, result.status)
        // The script sleeps for 300 s: returning at all, well before that, shows cancel did not wait for it.
        assertTrue((System.nanoTime() - started) / 1_000_000 < 120_000)
    }

    // --- refusals -------------------------------------------------------------------------------

    fun testDeniedToolsAreRefusedWhenTheSandboxIsTheOnlyLimit() {
        val exe = script("echo should not run; exit 9")
        val job = AgentJob(
            role = AgentRole.IMPLEMENT, kind = AgentKind.AGENTIC, prompt = "p", executable = exe,
            permissions = AgentPermissions(PermissionProfile.EDIT_WORKSPACE, deniedTools = listOf("Bash(git push *)"))
        )
        val result = agents.run(job)
        assertEquals(AgentStatus.FAILED, result.status)
        assertTrue(result.error!!, result.error!!.contains("cannot deny tools by name"))
    }

    fun testDeniedToolsUnderReadOnlyRunBecauseTheSandboxAlreadyForbidsThem() {
        val exe = script("""cat > /dev/null
echo '{"type":"item.completed","item":{"id":"a","type":"agent_message","text":"ok"}}'
echo '{"type":"turn.completed","usage":{}}'""")
        val job = AgentJob(
            role = AgentRole.IMPLEMENT, kind = AgentKind.AGENTIC, prompt = "p", executable = exe, workspace = workspace(),
            permissions = AgentPermissions(PermissionProfile.READ_ONLY, deniedTools = listOf("Bash"))
        )
        assertEquals(AgentStatus.SUCCEEDED, agents.run(job).status)
    }

    fun testASkillsJobIsRefusedByTheLayerNamingTheMissingCapability() {
        val job = agentic(role = AgentRole.CITATION_CHECK) { it.copy(needs = setOf(AgentCapability.CLAUDE_CODE_SKILLS)) }
        val result = agents.run(job)
        assertEquals(AgentStatus.FAILED, result.status)
        assertTrue(result.error!!, result.error!!.contains("codex-cli") && result.error!!.contains("claude code skills"))
    }

    fun testMcpServerNamesCodexCannotUseAreRefused() {
        val exe = script("exit 9")
        val job = AgentJob(
            role = AgentRole.IMPLEMENT, kind = AgentKind.AGENTIC, prompt = "p", executable = exe,
            mcp = listOf(McpServerConfig.Http("bad name.x", "http://localhost/mcp"))
        )
        val result = agents.run(job)
        assertEquals(AgentStatus.FAILED, result.status)
        assertTrue(result.error!!, result.error!!.contains("MCP server names"))
    }

    // --- check ----------------------------------------------------------------------------------

    fun testCheckReportsMissingProgram() {
        val status = AgentEngines.check(CodexCliEngine.ID, "/nonexistent/acadus-test/codex")
        assertFalse(status.available)
        assertTrue(status.detail, status.detail.contains("not found"))
    }

    fun testCheckPassesWhenVersionAndLoginWork() {
        val exe = script("""if [ "${'$'}1" = "--version" ]; then echo 'codex-cli 0.157.1'; else echo 'Logged in using ChatGPT'; fi""")
        val status = AgentEngines.check(CodexCliEngine.ID, exe)
        assertTrue(status.detail, status.available)
        assertEquals("codex-cli 0.157.1", status.version)
        assertEquals("codex-cli 0.157.1, logged in using ChatGPT", status.detail)
        assertNull(status.reason)
    }

    fun testCheckReportsNotLoggedIn() {
        val exe = script("""if [ "${'$'}1" = "--version" ]; then echo 'codex-cli 0.157.1'; else echo 'Not logged in'; exit 1; fi""")
        val status = AgentEngines.check(CodexCliEngine.ID, exe)
        assertFalse(status.available)
        assertTrue(status.detail, status.detail.contains("not logged in") && status.detail.contains("codex login"))
    }

    fun testCheckToleratesAReleaseWithoutLoginStatus() {
        val exe = script("""if [ "${'$'}1" = "--version" ]; then echo 'codex-cli 0.1.0'; else echo "error: unrecognized subcommand 'status'" >&2; exit 2; fi""")
        val status = AgentEngines.check(CodexCliEngine.ID, exe)
        assertTrue(status.detail, status.available)
        assertTrue(status.detail, status.detail.contains("login not checked"))
    }
}
