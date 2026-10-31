package com.jetbrains.acadus.agents

import com.intellij.execution.configurations.GeneralCommandLine
import com.jetbrains.acadus.agents.claudecli.ClaudeCliEngine
import java.io.File
import junit.framework.TestCase

/**
 * The exact command line each Claude Code caller built before the agent job layer existed, now
 * produced from the job the caller submits. The expected lists are the literals the earlier version
 * of this test asserted against the old direct calls, so they prove the migration changed no flag.
 */
class ClaudeCliArgvTest : TestCase() {

    private val engine = ClaudeCliEngine()

    private fun argv(cmd: GeneralCommandLine): List<String> = listOf(cmd.exePath) + cmd.parametersList.list

    private fun rewriteJob(model: String? = null) = AgentJob(
        role = AgentRole.REWRITE, kind = AgentKind.COMPLETION, prompt = "USER MESSAGE", systemPrompt = "SYSTEM",
        executable = "claude", model = model
    )

    fun testRewriteCallerArgv() {
        val cmd = engine.commandFor(rewriteJob(), "claude-sonnet-5")
        assertEquals(
            listOf(
                "claude", "-p", "USER MESSAGE", "--output-format", "json", "--strict-mcp-config",
                "--no-session-persistence", "--system-prompt", "SYSTEM", "--model", "claude-sonnet-5", "--tools", ""
            ),
            argv(cmd)
        )
        assertNull(cmd.workDirectory)
    }

    fun testRewriteCallerArgvWithoutModel() {
        assertEquals(
            listOf(
                "claude", "-p", "USER MESSAGE", "--output-format", "json", "--strict-mcp-config",
                "--no-session-persistence", "--system-prompt", "SYSTEM", "--tools", ""
            ),
            argv(engine.commandFor(rewriteJob(), null))
        )
        assertEquals(argv(engine.commandFor(rewriteJob(), null)), argv(engine.commandFor(rewriteJob(), "  ")))
    }

    fun testJobModelWinsOverTheResolvedModel() {
        val cmd = engine.commandFor(rewriteJob(model = "opus"), "claude-sonnet-5")
        assertEquals(listOf("--model", "opus"), argv(cmd).windowed(2).first { it[0] == "--model" })
    }

    fun testCompletionJobsGetNoToolsWhateverTheProfile() {
        val job = rewriteJob().copy(permissions = AgentPermissions(PermissionProfile.EDIT_AND_RUN))
        val args = argv(engine.commandFor(job, null))
        assertEquals(listOf("--tools", ""), args.windowed(2).first { it[0] == "--tools" })
        assertFalse("--permission-mode" in args)
    }

    fun testCitationCheckCallerArgv() {
        val job = AgentJob(
            role = AgentRole.CITATION_CHECK, kind = AgentKind.AGENTIC, prompt = "ARS PROMPT",
            workspace = File("/work/project"), permissions = AgentPermissions(PermissionProfile.READ_ONLY),
            needs = setOf(AgentCapability.CLAUDE_CODE_SKILLS), executable = "/opt/bin/claude"
        )
        val cmd = engine.commandFor(job, null)
        assertEquals(
            listOf(
                "/opt/bin/claude", "-p", "ARS PROMPT", "--output-format", "json", "--strict-mcp-config",
                "--no-session-persistence"
            ),
            argv(cmd)
        )
        assertEquals("/work/project", cmd.workDirectory?.path)
    }

    fun testTemplateMigrationCallerArgv() {
        val job = AgentJob(
            role = AgentRole.TEMPLATE_MIGRATION, kind = AgentKind.AGENTIC, prompt = "MIGRATE",
            workspace = File("/tmp/shadow"), permissions = AgentPermissions(PermissionProfile.EDIT_WORKSPACE),
            executable = "claude"
        )
        val cmd = engine.commandFor(job, null)
        assertEquals(
            listOf(
                "claude", "-p", "MIGRATE", "--output-format", "json", "--strict-mcp-config",
                "--no-session-persistence", "--permission-mode", "bypassPermissions"
            ),
            argv(cmd)
        )
        assertEquals("/tmp/shadow", cmd.workDirectory?.path)
    }

    fun testEditAndRunMapsToBypassPermissionsToo() {
        val job = AgentJob(
            role = AgentRole.IMPLEMENT, kind = AgentKind.AGENTIC, prompt = "BUILD", executable = "claude",
            permissions = AgentPermissions(PermissionProfile.EDIT_AND_RUN)
        )
        assertEquals(
            listOf("--permission-mode", "bypassPermissions"),
            argv(engine.commandFor(job, null)).windowed(2).first { it[0] == "--permission-mode" }
        )
    }

    fun testExplicitToolListsMcpAndLimits() {
        val job = AgentJob(
            role = AgentRole.PLAN, kind = AgentKind.AGENTIC, prompt = "PLAN", executable = "claude",
            permissions = AgentPermissions(
                PermissionProfile.READ_ONLY, allowedTools = listOf("Read", "Grep"), deniedTools = listOf("Bash(git push *)")
            ),
            mcp = listOf(
                McpServerConfig.Stdio("kb", "acadus-kb", listOf("mcp")),
                McpServerConfig.Http("ide", "http://localhost:64342/stream")
            ),
            limits = AgentLimits(maxTurns = 12, maxCostUsd = 2.5)
        )
        assertEquals(
            listOf(
                "claude", "-p", "PLAN", "--output-format", "json", "--strict-mcp-config", "--no-session-persistence",
                "--allowedTools", "Read,Grep", "--disallowedTools", "Bash(git push *)",
                "--mcp-config",
                """{"mcpServers":{"kb":{"command":"acadus-kb","args":["mcp"]},"ide":{"type":"http","url":"http://localhost:64342/stream"}}}""",
                "--max-turns", "12", "--max-budget-usd", "2.5"
            ),
            argv(engine.commandFor(job, null))
        )
    }

    fun testHealthProbeIsTheOldBareCommand() {
        // check() builds the same bare command ClaudeCliCheck did; here only its shape is pinned
        // through an equivalent job with no tools flag, so a change to the flag order shows up.
        val job = AgentJob(
            role = AgentRole.HEALTH_CHECK, kind = AgentKind.AGENTIC, prompt = "Reply with the single word OK and nothing else.",
            executable = "claude"
        )
        assertEquals(
            listOf(
                "claude", "-p", "Reply with the single word OK and nothing else.", "--output-format", "json",
                "--strict-mcp-config", "--no-session-persistence"
            ),
            argv(engine.commandFor(job, null))
        )
    }
}
