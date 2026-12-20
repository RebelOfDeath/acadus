package com.jetbrains.acadus.agents

import com.intellij.execution.configurations.GeneralCommandLine
import com.jetbrains.acadus.agents.codexcli.CodexCliEngine
import junit.framework.TestCase
import java.io.File

/** The exact `codex exec` command line each kind of job gets, and the sandbox each permission profile maps to. */
class CodexCliArgvTest : TestCase() {

    private val engine = CodexCliEngine()
    private val work = File("/work/dir")

    private fun argv(cmd: GeneralCommandLine): List<String> = listOf(cmd.exePath) + cmd.parametersList.list

    private val base = listOf("codex", "exec", "--json", "--ephemeral", "--skip-git-repo-check", "--color", "never")

    private fun agenticJob(profile: PermissionProfile, block: (AgentJob) -> AgentJob = { it }) = block(
        AgentJob(
            role = AgentRole.IMPLEMENT, kind = AgentKind.AGENTIC, prompt = "BUILD", executable = "codex",
            permissions = AgentPermissions(profile), workspace = work
        )
    )

    fun testEachProfileMapsToItsSandbox() {
        assertEquals("read-only", CodexCliEngine.sandboxFor(PermissionProfile.READ_ONLY))
        assertEquals("workspace-write", CodexCliEngine.sandboxFor(PermissionProfile.EDIT_WORKSPACE))
        assertEquals("danger-full-access", CodexCliEngine.sandboxFor(PermissionProfile.EDIT_AND_RUN))
    }

    fun testReadOnlyAgenticJob() {
        assertEquals(
            base + listOf("--sandbox", "read-only", "-C", "/work/dir", "-"),
            argv(engine.commandFor(agenticJob(PermissionProfile.READ_ONLY), null, work))
        )
    }

    fun testEditWorkspaceJobWithAModel() {
        val cmd = engine.commandFor(agenticJob(PermissionProfile.EDIT_WORKSPACE), "gpt-5.1-codex", work)
        assertEquals(
            base + listOf("--sandbox", "workspace-write", "-C", "/work/dir", "--model", "gpt-5.1-codex", "-"),
            argv(cmd)
        )
        assertEquals("/work/dir", cmd.workDirectory?.path)
    }

    fun testEditAndRunJobHasFullAccess() {
        assertEquals(
            base + listOf("--sandbox", "danger-full-access", "-C", "/work/dir", "-"),
            argv(engine.commandFor(agenticJob(PermissionProfile.EDIT_AND_RUN), null, work))
        )
    }

    fun testJobModelWinsOverTheResolvedModelAndBlankIsIgnored() {
        val withJobModel = argv(engine.commandFor(agenticJob(PermissionProfile.READ_ONLY) { it.copy(model = "mine") }, "role-model", work))
        assertEquals(listOf("--model", "mine"), withJobModel.windowed(2).first { it[0] == "--model" })
        assertFalse("--model" in argv(engine.commandFor(agenticJob(PermissionProfile.READ_ONLY), "  ", work)))
    }

    fun testCompletionJobsAreReadOnlyWithoutShellOrSearchWhateverTheProfile() {
        val job = AgentJob(
            role = AgentRole.REWRITE, kind = AgentKind.COMPLETION, prompt = "P", executable = "codex",
            permissions = AgentPermissions(PermissionProfile.EDIT_AND_RUN)
        )
        assertEquals(
            base + listOf(
                "--sandbox", "read-only", "-C", "/work/dir", "-c", "features.shell_tool=false", "-c", "web_search=\"disabled\"", "-"
            ),
            argv(engine.commandFor(job, null, work))
        )
    }

    fun testMcpServersBecomeConfigOverrides() {
        val job = agenticJob(PermissionProfile.READ_ONLY) {
            it.copy(
                mcp = listOf(
                    McpServerConfig.Stdio("kb", "acadus-kb", listOf("mcp", "--root=\"x\""), mapOf("TOKEN" to "a\"b")),
                    McpServerConfig.Http("ide", "http://localhost:64342/stream")
                )
            )
        }
        val args = argv(engine.commandFor(job, null, work))
        val overrides = args.windowed(2).filter { it[0] == "-c" }.map { it[1] }
        assertEquals(
            listOf(
                "mcp_servers.kb.command=\"acadus-kb\"",
                "mcp_servers.kb.args=[\"mcp\", \"--root=\\\"x\\\"\"]",
                "mcp_servers.kb.env={ TOKEN = \"a\\\"b\" }",
                "mcp_servers.ide.url=\"http://localhost:64342/stream\""
            ),
            overrides
        )
        assertEquals("-", args.last())
    }

    fun testThePromptHasTheSystemPromptFirstAndTheSchemaInstructionLast() {
        val plain = AgentJob(role = AgentRole.REWRITE, kind = AgentKind.COMPLETION, prompt = "USER", systemPrompt = "SYSTEM")
        assertEquals("SYSTEM\n\nUSER", engine.promptFor(plain))
        assertEquals("USER", engine.promptFor(plain.copy(systemPrompt = null)))
        val schema = plain.copy(output = AgentOutput.JsonSchema("""{"type":"object"}"""))
        assertEquals(
            "SYSTEM\n\nUSER\n\nReply with one JSON value, and nothing else, that satisfies this JSON Schema:\n{\"type\":\"object\"}",
            engine.promptFor(schema)
        )
    }

    fun testErrorTextUnwrapsAnApiErrorPassedOnAsJson() {
        assertEquals(
            "invalid_json_schema: bad schema",
            CodexCliEngine.errorText("""{"error":{"code":"invalid_json_schema","message":"bad schema"}}""")
        )
        assertEquals("plain failure", CodexCliEngine.errorText("plain failure"))
        assertEquals("", CodexCliEngine.errorText(null))
    }
}
