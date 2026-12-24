package io.acadus.agents

import com.intellij.openapi.progress.util.ProgressIndicatorBase
import io.acadus.settings.AcadusSettings
import io.acadus.settings.AiBackend
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File

class AgentServiceTest : AgentTestCase() {

    private fun records(): List<File> = recordsDir.listFiles { f -> f.name.endsWith(".json") }!!.toList()

    private fun onlyRecord(): JsonObject = Json.parseToJsonElement(records().single().readText()).jsonObject

    // --- role resolution ------------------------------------------------------------------------

    fun testRoleWithoutARowUsesTheDefaultEngine() {
        val resolved = agents.resolve(AgentRole.PLAN)
        assertEquals("fake", resolved.engineId)
        assertNull(resolved.model)
    }

    fun testRoleRowChoosesEngineAndModel() {
        val other = FakeAgentEngine("other")
        AgentEngine.EP_NAME.point.registerExtension(other, testRootDisposable)
        setRow(AgentRole.IMPLEMENT, engine = "other", model = "big-model")

        val result = agents.run(agentic())

        assertTrue(result.succeeded)
        assertTrue(fake.submitted.isEmpty())
        assertEquals("big-model", other.submitted.single().second)
    }

    fun testJobModelOverrideWinsOverTheRow() {
        setRow(AgentRole.IMPLEMENT, model = "from-row")
        agents.run(agentic { it.copy(model = "from-job") })
        assertEquals("from-job", fake.submitted.single().second)
    }

    fun testBlankRowFieldsFallBackToDefaults() {
        setRow(AgentRole.PLAN, engine = "  ", model = "")
        val resolved = agents.resolve(AgentRole.PLAN)
        assertEquals("fake", resolved.engineId)
        assertNull(resolved.model)
    }

    // --- refusals -------------------------------------------------------------------------------

    fun testUnknownEngineFailsNamingTheEngineAndWhereToChangeIt() {
        setRow(AgentRole.PLAN, engine = "does-not-exist")
        val result = agents.run(agentic(role = AgentRole.PLAN))

        assertEquals(AgentStatus.FAILED, result.status)
        val message = result.error!!
        assertTrue(message, message.contains("does-not-exist"))
        assertTrue(message, message.contains("fake"))
        assertTrue(message, message.contains("Settings > Tools > Acadus > Agents"))
    }

    fun testEngineThatCannotRunAgenticJobsIsRefused() {
        val completionOnly = FakeAgentEngine("chat", setOf(AgentCapability.COMPLETION))
        AgentEngine.EP_NAME.point.registerExtension(completionOnly, testRootDisposable)
        setRow(AgentRole.IMPLEMENT, engine = "chat")

        val result = agents.run(agentic())

        assertEquals(AgentStatus.FAILED, result.status)
        assertTrue(result.error!!, result.error!!.contains("chat") && result.error!!.contains("agentic"))
        assertTrue("the engine must not be called", completionOnly.submitted.isEmpty())
    }

    fun testMissingNeedIsRefusedWithTheReason() {
        val noSkills = FakeAgentEngine("plain", setOf(AgentCapability.COMPLETION, AgentCapability.AGENTIC))
        AgentEngine.EP_NAME.point.registerExtension(noSkills, testRootDisposable)
        setRow(AgentRole.REWRITE, engine = "plain")

        val result = agents.run(agentic(role = AgentRole.REWRITE) { it.copy(needs = setOf(AgentCapability.CLAUDE_CODE_SKILLS)) })

        assertEquals(AgentStatus.FAILED, result.status)
        assertTrue(result.error!!, result.error!!.contains("claude code skills"))
        assertTrue(noSkills.submitted.isEmpty())
    }

    fun testMcpServersNeedTheMcpCapability() {
        val noMcp = FakeAgentEngine("nomcp", setOf(AgentCapability.COMPLETION, AgentCapability.AGENTIC))
        AgentEngine.EP_NAME.point.registerExtension(noMcp, testRootDisposable)
        setRow(AgentRole.PLAN, engine = "nomcp")

        val result = agents.run(agentic(role = AgentRole.PLAN) { it.copy(mcp = listOf(McpServerConfig.Http("ide", "http://localhost:1"))) })

        assertEquals(AgentStatus.FAILED, result.status)
        assertTrue(result.error!!, result.error!!.contains("mcp"))
    }

    fun testUnavailableEngineFailsNamingEngineAndSettings() {
        fake.behavior = { _, handle ->
            handle.complete(AgentResult(AgentStatus.FAILED, error = "binary missing", engineUnavailable = true))
        }
        val result = agents.run(completion())

        assertEquals(AgentStatus.FAILED, result.status)
        assertTrue(result.engineUnavailable)
        val message = result.error!!
        assertTrue(message, message.contains("\"fake\"") && message.contains("binary missing"))
        assertTrue(message, message.contains("rewrite") && message.contains("Settings > Tools > Acadus > Agents"))
    }

    fun testEngineThatThrowsOnSubmitBecomesAFailedResult() {
        val broken = object : AgentEngine {
            override val id = "broken"
            override val capabilities = setOf(AgentCapability.COMPLETION)
            override fun check(executable: String?) = EngineStatus(false, reason = "no")
            override fun submit(job: AgentJob, resolvedModel: String?): AgentHandle = throw IllegalStateException("boom")
        }
        AgentEngine.EP_NAME.point.registerExtension(broken, testRootDisposable)
        setRow(AgentRole.REWRITE, engine = "broken")

        val result = agents.run(completion())

        assertEquals(AgentStatus.FAILED, result.status)
        assertTrue(result.error!!, result.error!!.contains("broken") && result.error!!.contains("boom"))
        assertEquals("a failed job still leaves a record", 1, records().size)
    }

    // --- structured output ----------------------------------------------------------------------

    private val reportSchema = AgentOutput.JsonSchema(
        """{"type":"object","required":["checked","unresolved"],"properties":{"checked":{"type":"integer"},"unresolved":{"type":"array","items":{"type":"string"}}}}"""
    )

    fun testReplyThatSatisfiesTheSchemaIsParsed() {
        fake.reply("Here you go:\n```json\n{\"checked\": 3, \"unresolved\": [\"a\"]}\n```")
        val result = agents.run(completion { it.copy(output = reportSchema) })

        assertEquals(AgentStatus.SUCCEEDED, result.status)
        assertEquals("3", result.parsed!!.jsonObject["checked"]!!.jsonPrimitive.content)
    }

    fun testReplyThatBreaksTheSchemaIsInvalidOutputWithTheText() {
        fake.reply("""{"checked": "three", "unresolved": []}""")
        val result = agents.run(completion { it.copy(output = reportSchema) })

        assertEquals(AgentStatus.INVALID_OUTPUT, result.status)
        assertTrue(result.error!!, result.error!!.contains("$.checked"))
        assertTrue("the reply stays available", result.text.contains("three"))
        assertNull(result.parsed)
    }

    fun testReplyWithoutJsonIsInvalidOutput() {
        fake.reply("I could not find any problems.")
        val result = agents.run(completion { it.copy(output = reportSchema) })
        assertEquals(AgentStatus.INVALID_OUTPUT, result.status)
    }

    fun testSchemaThatIsNotJsonFailsBeforeTheEngineRuns() {
        val result = agents.run(completion { it.copy(output = AgentOutput.JsonSchema("{nope")) })
        assertEquals(AgentStatus.FAILED, result.status)
        assertTrue(fake.submitted.isEmpty())
    }

    fun testFailedJobsAreNotValidatedAgainstTheSchema() {
        fake.behavior = { _, handle -> handle.complete(AgentResult(AgentStatus.FAILED, error = "model down")) }
        val result = agents.run(completion { it.copy(output = reportSchema) })
        assertEquals(AgentStatus.FAILED, result.status)
        assertEquals("model down", result.error)
    }

    // --- timeout and cancellation ---------------------------------------------------------------

    fun testTimeoutCancelsTheEngineAndReportsTimedOut() {
        fake.hang()
        val started = System.nanoTime()
        val result = agents.run(completion { it.copy(limits = AgentLimits(timeoutMs = 300)) })

        assertEquals(AgentStatus.TIMED_OUT, result.status)
        assertTrue(fake.cancelled.get())
        assertTrue(result.error!!, result.error!!.contains("did not finish"))
        assertTrue("returned without waiting for the hung engine", (System.nanoTime() - started) / 1_000_000 < 60_000)
        assertEquals("timed_out", onlyRecord()["status"]!!.jsonPrimitive.content)
    }

    fun testCancellingTheIndicatorCancelsTheJob() {
        fake.hang()
        val indicator = ProgressIndicatorBase()
        Thread { Thread.sleep(250); indicator.cancel() }.start()

        val result = agents.run(completion(), indicator)

        assertEquals(AgentStatus.CANCELLED, result.status)
        assertTrue(fake.cancelled.get())
    }

    fun testCancelOnTheHandleBeforeAwaitIsCancelled() {
        fake.hang()
        val handle = fake.submit(completion(), null)
        handle.cancel()
        handle.cancel()
        assertEquals(AgentStatus.CANCELLED, handle.await(null, 1_000).status)
    }

    fun testAJobThatFinishesInTimeIsNotTimedOut() {
        val result = agents.run(completion { it.copy(limits = AgentLimits(timeoutMs = 10_000)) })
        assertEquals(AgentStatus.SUCCEEDED, result.status)
        assertFalse(fake.cancelled.get())
    }

    fun testListenersSeeEventsFromBeforeTheyWereAdded() {
        val handle = CompletableAgentHandle("j")
        handle.emit(AgentEvent.Text("early"))
        val seen = mutableListOf<AgentEvent>()
        handle.addListener { seen += it }
        handle.emit(AgentEvent.ToolCall("Read"))
        assertEquals(listOf<AgentEvent>(AgentEvent.Text("early"), AgentEvent.ToolCall("Read")), seen)
    }

    // --- records --------------------------------------------------------------------------------

    fun testASucceededJobDoesNotReadTheSecrets() {
        var read = 0
        agents.secrets = { read++; listOf("sk-secret-key-123") }
        fake.behavior = { _, handle -> handle.complete(AgentResult(AgentStatus.SUCCEEDED, text = "ok")) }

        agents.run(completion())

        assertEquals(0, read)
        assertEquals(1, records().size)
    }

    fun testRecordHoldsTheJobFactsAndNotThePromptOrSecrets() {
        agents.secrets = { listOf("sk-secret-key-123") }
        fake.behavior = { _, handle ->
            handle.complete(
                AgentResult(
                    AgentStatus.FAILED,
                    error = "401 for key sk-secret-key-123",
                    usage = AgentUsage(
                        inputTokens = 10, outputTokens = 20, cacheReadTokens = 300, cacheCreationTokens = 40, costUsd = 0.5, turns = 2
                    )
                )
            )
        }
        setRow(AgentRole.REWRITE, model = "m-1")
        val job = completion(prompt = "The manuscript says accuracy is 92%") {
            it.copy(
                systemPrompt = "SYSTEM TEXT",
                promptTemplate = PromptRef("rewrite.system", 1),
                workspace = File("/tmp/ws"),
                mcp = listOf(McpServerConfig.Stdio("kb", "acadus-kb", env = mapOf("TOKEN" to "env-secret-999")))
            )
        }

        agents.run(job)

        val text = records().single().readText()
        assertEquals(job.id + ".json", records().single().name)
        assertFalse(text, text.contains("sk-secret-key-123"))
        assertFalse("prompt text must not be recorded", text.contains("accuracy is 92%"))
        assertFalse("system prompt must not be recorded", text.contains("SYSTEM TEXT"))
        assertFalse("mcp environments must not be recorded", text.contains("env-secret-999"))
        val record = onlyRecord()
        assertEquals("rewrite", record["role"]!!.jsonPrimitive.content)
        assertEquals("fake", record["engine"]!!.jsonPrimitive.content)
        assertEquals("m-1", record["model"]!!.jsonPrimitive.content)
        assertEquals("rewrite.system", record["promptTemplateId"]!!.jsonPrimitive.content)
        assertEquals("1", record["promptTemplateVersion"]!!.jsonPrimitive.content)
        assertEquals("failed", record["status"]!!.jsonPrimitive.content)
        assertEquals("20", record["outputTokens"]!!.jsonPrimitive.content)
        assertEquals("300", record["cacheReadTokens"]!!.jsonPrimitive.content)
        assertEquals("40", record["cacheCreationTokens"]!!.jsonPrimitive.content)
        val keys = record.keys.toList()
        assertEquals(
            listOf("outputTokens", "cacheReadTokens", "cacheCreationTokens", "costUsd"),
            keys.subList(keys.indexOf("outputTokens"), keys.indexOf("costUsd") + 1)
        )
        assertEquals("0.5", record["costUsd"]!!.jsonPrimitive.content)
        assertEquals("401 for key ***", record["error"]!!.jsonPrimitive.content)
        assertTrue(record["durationMs"]!!.jsonPrimitive.content.toLong() >= 0)
        assertEquals("kb", record["mcpServers"]!!.toString().trim('[', ']', '"'))
    }

    fun testRedactIgnoresBlankSecrets() {
        assertEquals("a ***", AgentJobRecord.redact("a key", listOf("", "key")))
        assertNull(AgentJobRecord.redact(null, listOf("x")))
    }

    fun testUnwritableRecordDirectoryDoesNotFailTheJob() {
        val blocker = File.createTempFile("not-a-dir", ".txt")
        try {
            agents.recordsDir = { File(blocker, "sub") }
            assertEquals(AgentStatus.SUCCEEDED, agents.run(completion()).status)
        } finally {
            blocker.delete()
        }
    }

    fun testNoRecordDirectoryMeansNoRecord() {
        agents.recordsDir = { null }
        assertEquals(AgentStatus.SUCCEEDED, agents.run(completion()).status)
        assertTrue(records().isEmpty())
    }

    fun testEachJobGetsItsOwnRecord() {
        agents.run(completion())
        agents.run(completion())
        assertEquals(2, records().size)
    }

    // --- the rewrite role maps from the old backend settings ------------------------------------

    fun testRewriteRoleFollowsTheOldClaudeCliBackendAndModel() {
        val state = AcadusSettings.getInstance().state
        state.agentDefaultEngine = "something-else"
        state.aiBackend = AiBackend.CLAUDE_CLI
        state.claudeCliModel = "claude-opus-legacy"

        val resolved = agents.resolve(AgentRole.REWRITE)

        assertEquals("claude-cli", resolved.engineId)
        assertEquals("claude-opus-legacy", resolved.model)
    }

    fun testTextCheckResolvesLikeRewrite() {
        val state = AcadusSettings.getInstance().state
        state.aiBackend = AiBackend.CLAUDE_CLI
        state.claudeCliModel = "claude-opus-legacy"

        val resolved = agents.resolve(AgentRole.TEXT_CHECK)

        assertEquals("claude-cli" to "claude-opus-legacy", resolved.engineId to resolved.model)
    }

    fun testOtherRolesDoNotInheritTheLegacyRewriteChoice() {
        val state = AcadusSettings.getInstance().state
        state.aiBackend = AiBackend.CLAUDE_CLI
        state.claudeCliModel = "claude-opus-legacy"

        val resolved = agents.resolve(AgentRole.PLAN)

        assertEquals("fake", resolved.engineId)
        assertNull(resolved.model)
    }

    fun testRewriteRoleRowBeatsTheLegacyChoice() {
        val state = AcadusSettings.getInstance().state
        state.aiBackend = AiBackend.CLAUDE_CLI
        state.claudeCliModel = "claude-opus-legacy"
        setRow(AgentRole.REWRITE, engine = "fake", model = "row-model")

        val resolved = agents.resolve(AgentRole.REWRITE)

        assertEquals("fake", resolved.engineId)
        assertEquals("row-model", resolved.model)
    }

    fun testLegacyModelDoesNotLeakToAnotherEngine() {
        val state = AcadusSettings.getInstance().state
        state.aiBackend = AiBackend.CLAUDE_CLI
        state.claudeCliModel = "claude-opus-legacy"
        setRow(AgentRole.REWRITE, engine = "fake")

        assertNull(agents.resolve(AgentRole.REWRITE).model)
    }

    fun testHttpBackendMapsToTheOpenAiCompatibleEngine() {
        AcadusSettings.getInstance().state.aiBackend = AiBackend.HTTP
        assertEquals("openai-compatible", agents.resolve(AgentRole.REWRITE).engineId)
    }

    fun testNoRewriteBackendFallsBackToTheDefaultEngine() {
        AcadusSettings.getInstance().state.aiBackend = AiBackend.NONE
        assertEquals("fake", agents.resolve(AgentRole.REWRITE).engineId)
    }

    fun testSavedRowsDropEmptyRowsAndRoundTrip() {
        AgentRoleResolver.saveRows(
            mapOf(
                AgentRole.REWRITE to ("claude-cli" to "m"),
                AgentRole.PLAN to ("" to ""),
                AgentRole.IMPLEMENT to ("" to "  big ")
            )
        )
        val rows = AgentRoleResolver.rows()
        assertEquals("claude-cli" to "m", rows[AgentRole.REWRITE])
        assertEquals("" to "", rows[AgentRole.PLAN])
        assertEquals("" to "big", rows[AgentRole.IMPLEMENT])
        assertEquals(2, AcadusSettings.getInstance().state.agentRoles.size)
        assertEquals(AgentRole.ALL.toSet(), rows.keys)
    }
}
