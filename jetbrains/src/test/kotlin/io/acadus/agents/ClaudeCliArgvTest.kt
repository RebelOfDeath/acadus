package io.acadus.agents

import com.intellij.execution.configurations.GeneralCommandLine
import io.acadus.agents.claudecli.ClaudeCliEngine
import java.io.File
import junit.framework.TestCase

/**
 * The exact command line each Claude Code caller built before the agent job layer existed, now
 * produced from the job the caller submits. The expected lists started as the literals the earlier version
 * of this test asserted against the old direct calls, so they proved the migration changed no flag.
 * Enforced permission profiles then added deliberate `--disallowedTools` flags to agentic jobs
 * (see [testEachProfileDeniesItsTools]); completion jobs and EDIT_AND_RUN jobs are unchanged.
 */
class ClaudeCliArgvTest : TestCase() {

    private val engine = ClaudeCliEngine().also { it.environment = { emptyMap() } }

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
                "--no-session-persistence", "--safe-mode", "--system-prompt", "SYSTEM", "--model", "claude-sonnet-5", "--tools", "",
                "--max-turns", "1"
            ),
            argv(cmd)
        )
        assertNull(cmd.workDirectory)
    }

    fun testRewriteCallerArgvWithoutModel() {
        assertEquals(
            listOf(
                "claude", "-p", "USER MESSAGE", "--output-format", "json", "--strict-mcp-config",
                "--no-session-persistence", "--safe-mode", "--system-prompt", "SYSTEM", "--tools", "", "--max-turns", "1"
            ),
            argv(engine.commandFor(rewriteJob(), null))
        )
        assertEquals(argv(engine.commandFor(rewriteJob(), null)), argv(engine.commandFor(rewriteJob(), "  ")))
    }

    fun testACompletionJobIsBareWithAnApiKeyAndPassesItsEffortAndSchema() {
        engine.environment = { mapOf("ANTHROPIC_API_KEY" to "k") }
        val job = rewriteJob().copy(effort = "medium", output = AgentOutput.JsonSchema("{\"type\":\"object\"}"))

        assertEquals(
            listOf(
                "claude", "-p", "USER MESSAGE", "--output-format", "json", "--strict-mcp-config",
                "--no-session-persistence", "--bare", "--system-prompt", "SYSTEM", "--effort", "medium", "--tools", "",
                "--json-schema", "{\"type\":\"object\"}", "--max-turns", "4"
            ),
            argv(engine.commandFor(job, null))
        )
    }

    fun testABlankApiKeyIsNoApiKey() {
        engine.environment = { mapOf("ANTHROPIC_API_KEY" to "  ") }
        assertTrue("--safe-mode" in argv(engine.commandFor(rewriteJob(), null)))
    }

    fun testAnAgenticJobKeepsTheSetupOfThePerson() {
        val args = argv(engine.commandFor(AgentJob(role = AgentRole.IMPLEMENT, kind = AgentKind.AGENTIC, prompt = "p"), null))
        for (flag in listOf("--bare", "--safe-mode", "--max-turns")) assertFalse(flag, flag in args)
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
                "--no-session-persistence", "--permission-mode", "bypassPermissions", "--disallowedTools", "Bash"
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
                "--allowedTools", "Read,Grep", "--disallowedTools", "Edit,Write,NotebookEdit,Bash,Bash(git push *)",
                "--mcp-config",
                """{"mcpServers":{"kb":{"command":"acadus-kb","args":["mcp"]},"ide":{"type":"http","url":"http://localhost:64342/stream"}}}""",
                "--max-turns", "12", "--max-budget-usd", "2.5"
            ),
            argv(engine.commandFor(job, null))
        )
    }

    fun testHealthProbeShapeWithAFullAccessProfile() {
        // check() builds the same bare command ClaudeCliCheck did and never goes through a job, so it
        // carries no profile flags. Here its shape is pinned through an equivalent EDIT_AND_RUN job,
        // which adds no profile flag either, minus the bypass flag a job of that profile sets.
        val job = AgentJob(
            role = AgentRole.HEALTH_CHECK, kind = AgentKind.AGENTIC, prompt = "Reply with the single word OK and nothing else.",
            executable = "claude", permissions = AgentPermissions(PermissionProfile.EDIT_AND_RUN)
        )
        assertEquals(
            listOf(
                "claude", "-p", "Reply with the single word OK and nothing else.", "--output-format", "json",
                "--strict-mcp-config", "--no-session-persistence", "--permission-mode", "bypassPermissions"
            ),
            argv(engine.commandFor(job, null))
        )
    }

    private fun profileJob(profile: PermissionProfile, permissions: (AgentPermissions) -> AgentPermissions = { it }) = AgentJob(
        role = AgentRole.IMPLEMENT, kind = AgentKind.AGENTIC, prompt = "P", executable = "claude",
        permissions = permissions(AgentPermissions(profile))
    )

    private fun denied(job: AgentJob): String? =
        argv(engine.commandFor(job, null)).windowed(2).firstOrNull { it[0] == "--disallowedTools" }?.get(1)

    fun testEachProfileDeniesItsTools() {
        assertEquals("Edit,Write,NotebookEdit,Bash", denied(profileJob(PermissionProfile.READ_ONLY)))
        assertEquals("Bash", denied(profileJob(PermissionProfile.EDIT_WORKSPACE)))
        assertNull("EDIT_AND_RUN denies nothing", denied(profileJob(PermissionProfile.EDIT_AND_RUN)))
    }

    fun testAJobLiftsAProfileRuleByAllowingATool() {
        val readOnly = profileJob(PermissionProfile.READ_ONLY) { it.copy(allowedTools = listOf("Read", "Bash(git status)")) }
        assertEquals("Edit,Write,NotebookEdit", denied(readOnly))
        val editor = profileJob(PermissionProfile.EDIT_WORKSPACE) { it.copy(allowedTools = listOf("Bash(latexmk *)")) }
        assertNull(denied(editor))
        val writer = profileJob(PermissionProfile.READ_ONLY) { it.copy(allowedTools = listOf("Write")) }
        assertEquals("Edit,NotebookEdit,Bash", denied(writer))
    }

    fun testTheJobsOwnDeniedToolsAreKeptAndNotRepeated() {
        val job = profileJob(PermissionProfile.EDIT_WORKSPACE) { it.copy(deniedTools = listOf("Bash", "WebFetch")) }
        assertEquals("Bash,WebFetch", denied(job))
    }

    fun testDeniedToolsOfACompletionJobAreOnlyTheJobsOwn() {
        val job = rewriteJob().copy(permissions = AgentPermissions(PermissionProfile.READ_ONLY, deniedTools = listOf("WebFetch")))
        assertEquals("WebFetch", denied(job))
        assertNull(denied(rewriteJob()))
    }
}
