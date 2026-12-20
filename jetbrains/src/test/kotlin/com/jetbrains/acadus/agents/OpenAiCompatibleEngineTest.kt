package com.jetbrains.acadus.agents

import com.intellij.openapi.progress.util.ProgressIndicatorBase
import com.jetbrains.acadus.agents.openai.OpenAiCompatibleEngine
import com.jetbrains.acadus.settings.AcadusSettings
import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.net.InetSocketAddress
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors

/**
 * The openai-compatible engine against a local HTTP server on a free port (JDK `com.sun.net.httpserver`),
 * so the wire, the retries, the structured-output ladder and the scrubbing run with no real endpoint.
 */
class OpenAiCompatibleEngineTest : AgentTestCase() {

    private class Req(val path: String, val authorization: String?, val body: String) {
        val json: JsonObject? get() = runCatching { Json.parseToJsonElement(body).jsonObject }.getOrNull()
        val responseFormat: String? get() = json?.get("response_format")?.jsonObject?.get("type")?.jsonPrimitive?.content
        val system: String? get() = json?.get("messages")?.jsonArray?.map { it.jsonObject }
            ?.firstOrNull { it["role"]?.jsonPrimitive?.content == "system" }?.get("content")?.jsonPrimitive?.content
    }

    private class Reply(val status: Int = 200, val body: String = "", val headers: Map<String, String> = emptyMap(), val delayMs: Long = 0)

    private lateinit var server: HttpServer
    private val requests = CopyOnWriteArrayList<Req>()
    private var handler: (Req, Int) -> Reply = { _, _ -> ok("fine") }
    private lateinit var engine: OpenAiCompatibleEngine

    private val key = "sk-test-SECRETKEY1234567890"
    private val port get() = server.address.port
    private var savedEndpoint = ""
    private var savedModel = ""

    private fun completionBody(text: String) =
        """{"choices":[{"message":{"role":"assistant","content":${Json.encodeToString(kotlinx.serialization.serializer<String>(), text)}}}],"usage":{"prompt_tokens":5,"completion_tokens":7}}"""

    private fun ok(text: String) = Reply(body = completionBody(text))

    private fun error(status: Int, message: String) = Reply(status, """{"error":{"message":${Json.encodeToString(kotlinx.serialization.serializer<String>(), message)}}}""")

    override fun setUp() {
        super.setUp()
        server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.executor = Executors.newCachedThreadPool()
        server.createContext("/") { exchange -> serve(exchange) }
        server.start()

        val state = AcadusSettings.getInstance().state
        savedEndpoint = state.httpEndpointBaseUrl
        savedModel = state.httpModelName
        state.httpEndpointBaseUrl = "http://127.0.0.1:$port/v1"
        state.httpModelName = "test-model"

        engine = AgentEngines.find(OpenAiCompatibleEngine.ID) as OpenAiCompatibleEngine
        engine.keyProvider = { key }
        engine.retryDelayMs = 10
        engine.defaultTimeoutMs = null
        OpenAiCompatibleEngine.forgetEndpoints()
        setRow(AgentRole.REWRITE, engine = OpenAiCompatibleEngine.ID)
        setRow(AgentRole.PLAN, engine = OpenAiCompatibleEngine.ID)
    }

    override fun tearDown() {
        try {
            server.stop(0)
            (server.executor as java.util.concurrent.ExecutorService).shutdownNow()
            val state = AcadusSettings.getInstance().state
            state.httpEndpointBaseUrl = savedEndpoint
            state.httpModelName = savedModel
            engine.keyProvider = { runCatching { com.jetbrains.acadus.settings.AcadusConfig.resolveApiKeyGlobal() }.getOrNull() }
            engine.retryDelayMs = 2_000
            engine.defaultTimeoutMs = null
            OpenAiCompatibleEngine.forgetEndpoints()
        } finally {
            super.tearDown()
        }
    }

    private fun serve(exchange: HttpExchange) {
        val body = exchange.requestBody.readBytes().toString(Charsets.UTF_8)
        val req = Req(exchange.requestURI.path, exchange.requestHeaders.getFirst("Authorization"), body)
        requests += req
        val reply = try {
            handler(req, requests.size)
        } catch (e: Exception) {
            Reply(500, "handler failed: ${e.message}")
        }
        if (reply.delayMs > 0) Thread.sleep(reply.delayMs)
        val bytes = reply.body.toByteArray()
        reply.headers.forEach { (k, v) -> exchange.responseHeaders.add(k, v) }
        exchange.responseHeaders.add("Content-Type", "application/json")
        try {
            exchange.sendResponseHeaders(reply.status, if (bytes.isEmpty()) -1 else bytes.size.toLong())
            if (bytes.isNotEmpty()) exchange.responseBody.use { it.write(bytes) }
        } catch (_: java.io.IOException) {
            // The client gave up (timeout or cancel).
        } finally {
            exchange.close()
        }
    }

    private val schema = """{"type":"object","properties":{"a":{"type":"integer"}},"required":["a"],"${'$'}schema":"http://json-schema.org/draft-07/schema#"}"""

    private fun rewriteJob(block: (AgentJob) -> AgentJob = { it }) =
        block(AgentJob(role = AgentRole.REWRITE, kind = AgentKind.COMPLETION, prompt = "USER", systemPrompt = "SYSTEM"))

    private fun structured() = rewriteJob { it.copy(output = AgentOutput.JsonSchema(schema)) }

    private fun record() = recordsDir.listFiles()!!.joinToString("\n") { it.readText() }

    // --- success --------------------------------------------------------------------------------

    fun testTheEngineIsRegisteredForCompletionOnly() {
        assertEquals(setOf(AgentCapability.COMPLETION, AgentCapability.STRUCTURED_OUTPUT), engine.capabilities)
        assertSame(engine, AgentEngines.find("openai-compatible"))
    }

    fun testSuccessSendsTheChatRequestAndReturnsTextAndUsage() {
        handler = { _, _ -> ok("Rewritten.") }
        val result = agents.run(rewriteJob { it.copy(limits = AgentLimits(maxOutputTokens = 123)) })

        assertEquals(result.error, AgentStatus.SUCCEEDED, result.status)
        assertEquals("Rewritten.", result.text)
        assertEquals(5L, result.usage?.inputTokens)
        assertEquals(7L, result.usage?.outputTokens)
        val req = requests.single()
        assertEquals("/v1/chat/completions", req.path)
        assertEquals("Bearer $key", req.authorization)
        val json = req.json!!
        assertEquals("test-model", json["model"]!!.jsonPrimitive.content)
        assertEquals("123", json["max_tokens"]!!.jsonPrimitive.content)
        assertEquals("SYSTEM", req.system)
        assertEquals("USER", json["messages"]!!.jsonArray[1].jsonObject["content"]!!.jsonPrimitive.content)
        assertNull("a plain text job asks for no format", req.responseFormat)
        assertTrue(record().contains("\"engine\": \"openai-compatible\""))
    }

    fun testEventsCarryTextAndUsage() {
        handler = { _, _ -> ok("Hi.") }
        val handle = engine.submit(rewriteJob(), null)
        handle.await(null, 20_000)
        val events = mutableListOf<AgentEvent>()
        handle.addListener { events += it }
        assertTrue(events.contains(AgentEvent.Text("Hi.")))
        assertTrue(events.any { it is AgentEvent.UsageUpdate })
    }

    fun testJobModelBeatsRoleModelBeatsSetting() {
        setRow(AgentRole.IMPLEMENT, engine = OpenAiCompatibleEngine.ID, model = "role-model")
        agents.run(rewriteJob { it.copy(role = AgentRole.IMPLEMENT) })
        agents.run(rewriteJob { it.copy(role = AgentRole.IMPLEMENT, model = "job-model") })
        agents.run(rewriteJob())
        assertEquals(
            listOf("role-model", "job-model", "test-model"),
            requests.map { it.json!!["model"]!!.jsonPrimitive.content }
        )
    }

    // --- failures -------------------------------------------------------------------------------

    fun test401NamesTheKeyProblemWithoutTheKey() {
        handler = { _, _ -> error(401, "Incorrect API key provided: $key") }
        val result = agents.run(rewriteJob())

        assertEquals(AgentStatus.FAILED, result.status)
        assertTrue(result.engineUnavailable)
        assertTrue(result.error!!, result.error!!.contains("rejected the API key") && result.error!!.contains("openai-compatible"))
        assertFalse(result.error!!.contains(key))
        assertEquals("a 401 is not retried", 1, requests.size)
        assertFalse(record().contains(key))
    }

    fun testRateLimitIsRetriedAndThenSucceeds() {
        handler = { _, n -> if (n < 3) Reply(429, "{}", mapOf("Retry-After" to "0")) else ok("after retries") }
        val result = agents.run(rewriteJob())
        assertEquals(result.error, AgentStatus.SUCCEEDED, result.status)
        assertEquals("after retries", result.text)
        assertEquals(3, requests.size)
    }

    fun testRateLimitThatNeverEndsFailsAfterTwoRetries() {
        handler = { _, _ -> error(429, "slow down") }
        val result = agents.run(rewriteJob())
        assertEquals(AgentStatus.FAILED, result.status)
        assertTrue(result.error!!, result.error!!.contains("rate limiting"))
        assertEquals(3, requests.size)
    }

    fun testServerErrorIsRetried() {
        handler = { _, n -> if (n == 1) error(503, "overloaded") else ok("recovered") }
        val result = agents.run(rewriteJob())
        assertEquals(AgentStatus.SUCCEEDED, result.status)
        assertEquals(2, requests.size)
    }

    fun testPersistentServerErrorFailsWithItsStatus() {
        handler = { _, _ -> error(500, "internal boom") }
        val result = agents.run(rewriteJob())
        assertEquals(AgentStatus.FAILED, result.status)
        assertTrue(result.error!!, result.error!!.contains("HTTP 500") && result.error!!.contains("internal boom"))
        assertEquals(3, requests.size)
    }

    fun testJobTimeoutEndsTheJobAsTimedOut() {
        handler = { _, _ -> Reply(200, completionBody("late"), delayMs = 3_000) }
        val result = agents.run(rewriteJob { it.copy(limits = AgentLimits(timeoutMs = 300)) })
        assertEquals(AgentStatus.TIMED_OUT, result.status)
    }

    fun testRequestTimeoutWithoutAJobLimitFailsNamingTheEndpoint() {
        engine.defaultTimeoutMs = 300
        handler = { _, _ -> Reply(200, completionBody("late"), delayMs = 3_000) }
        val result = agents.run(rewriteJob())
        assertEquals(AgentStatus.FAILED, result.status)
        assertTrue(result.error!!, result.error!!.contains("no reply within") && result.error!!.contains("http://127.0.0.1:$port"))
    }

    fun testCancellingStopsTheRequest() {
        handler = { _, _ -> Reply(200, completionBody("late"), delayMs = 120_000) }
        val indicator = ProgressIndicatorBase()
        Thread { Thread.sleep(300); indicator.cancel() }.start()
        val started = System.nanoTime()
        val result = agents.run(rewriteJob(), indicator)
        assertEquals(AgentStatus.CANCELLED, result.status)
        assertTrue("cancel must not wait for the server", (System.nanoTime() - started) / 1_000_000 < 60_000)
    }

    fun testMalformedReplyBodyIsAFailure() {
        handler = { _, _ -> Reply(200, "<html>gateway</html>") }
        val result = agents.run(rewriteJob())
        assertEquals(AgentStatus.FAILED, result.status)
        assertTrue(result.error!!, result.error!!.contains("not JSON"))
    }

    fun testReplyWithoutChoicesOrContentIsAFailure() {
        handler = { _, _ -> Reply(200, """{"choices":[]}""") }
        assertTrue(agents.run(rewriteJob()).error!!.contains("without any choice"))
        handler = { _, _ -> Reply(200, """{"choices":[{"message":{"content":null,"refusal":"No."}}]}""") }
        assertTrue(agents.run(rewriteJob()).error!!.contains("declined: No."))
        handler = { _, _ -> Reply(200, """{"choices":[{"message":{"content":"  "}}]}""") }
        assertTrue(agents.run(rewriteJob()).error!!.contains("reply was empty"))
    }

    fun testContentGivenAsPartsIsJoined() {
        handler = { _, _ -> Reply(200, """{"choices":[{"message":{"content":[{"type":"text","text":"A"},{"type":"text","text":"B"}]}}]}""") }
        assertEquals("AB", agents.run(rewriteJob()).text)
    }

    fun testOtherBadRequestsFailWithTheEndpointsMessageAndDoNotStepDown() {
        handler = { _, _ -> error(400, "The model `nope` does not exist") }
        val result = agents.run(structured())
        assertEquals(AgentStatus.FAILED, result.status)
        assertTrue(result.error!!, result.error!!.contains("HTTP 400") && result.error!!.contains("does not exist"))
        assertEquals(1, requests.size)
    }

    // --- structured output ----------------------------------------------------------------------

    fun testSchemaJobAsksForJsonSchemaAndTheLayerParsesTheReply() {
        handler = { _, _ -> ok("""{"a": 3}""") }
        val result = agents.run(structured())
        assertEquals(result.error, AgentStatus.SUCCEEDED, result.status)
        assertEquals("3", result.parsed!!.jsonObject["a"]!!.jsonPrimitive.content)
        val format = requests.single().json!!["response_format"]!!.jsonObject
        assertEquals("json_schema", format["type"]!!.jsonPrimitive.content)
        val inner = format["json_schema"]!!.jsonObject
        assertEquals("false", inner["strict"]!!.jsonPrimitive.content)
        assertFalse("the \$schema keyword is dropped", inner["schema"]!!.jsonObject.containsKey("\$schema"))
        assertEquals("SYSTEM", requests.single().system)
    }

    fun testSchemaFallsBackFromJsonSchemaToJsonObjectToPlainTextAndRemembersIt() {
        handler = { req, _ ->
            when (req.responseFormat) {
                "json_schema" -> error(400, "Invalid parameter: response_format of type json_schema is not supported with this model")
                "json_object" -> error(400, "'response_format' json_object is not supported by this endpoint")
                else -> ok("Here you go:\n```json\n{\"a\": 1}\n```")
            }
        }
        val first = agents.run(structured())

        assertEquals(first.error, AgentStatus.SUCCEEDED, first.status)
        assertEquals("1", first.parsed!!.jsonObject["a"]!!.jsonPrimitive.content)
        assertEquals(listOf("json_schema", "json_object", null), requests.map { it.responseFormat })
        assertTrue("the schema reaches the model in the prompt once the format is gone", requests[1].system!!.contains("JSON Schema"))
        assertTrue(requests[2].system!!.contains("\"a\""))
        assertEquals("text", OpenAiCompatibleEngine.rememberedFormat("http://127.0.0.1:$port/v1", "test-model"))

        val second = agents.run(structured())
        assertEquals(AgentStatus.SUCCEEDED, second.status)
        assertEquals("the endpoint is asked once, in the format it accepted", 4, requests.size)
        assertNull(requests[3].responseFormat)
    }

    fun testSchemaStopsAtJsonObjectWhenThatIsAccepted() {
        handler = { req, _ ->
            if (req.responseFormat == "json_schema") error(422, "json_schema unsupported") else ok("""{"a":2}""")
        }
        val result = agents.run(structured())
        assertEquals(AgentStatus.SUCCEEDED, result.status)
        assertEquals(listOf("json_schema", "json_object"), requests.map { it.responseFormat })
        assertEquals("json_object", OpenAiCompatibleEngine.rememberedFormat("http://127.0.0.1:$port/v1", "test-model"))
    }

    fun testReplyThatBreaksTheSchemaIsInvalidOutput() {
        handler = { _, _ -> ok("""{"a":"three"}""") }
        val result = agents.run(structured())
        assertEquals(AgentStatus.INVALID_OUTPUT, result.status)
    }

    fun testMaxTokensIsResentAsMaxCompletionTokensWhenTheModelDemandsIt() {
        handler = { req, _ ->
            if (req.json!!.containsKey("max_tokens")) error(400, "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.")
            else ok("fine")
        }
        val result = agents.run(rewriteJob { it.copy(limits = AgentLimits(maxOutputTokens = 50)) })
        assertEquals(result.error, AgentStatus.SUCCEEDED, result.status)
        assertEquals("50", requests.last().json!!["max_completion_tokens"]!!.jsonPrimitive.content)
    }

    fun testTemperatureIsDroppedWhenTheModelRejectsIt() {
        handler = { req, _ ->
            if (req.json!!.containsKey("temperature")) error(400, "Unsupported value: 'temperature' does not support 0.2 with this model.")
            else ok("fine")
        }
        val result = agents.run(rewriteJob())
        assertEquals(result.error, AgentStatus.SUCCEEDED, result.status)
        assertFalse(requests.last().json!!.containsKey("temperature"))
    }

    // --- scrubbing ------------------------------------------------------------------------------

    fun testNoMessageOrRecordHoldsTheKeyOrTheUrlPath() {
        AcadusSettings.getInstance().state.httpEndpointBaseUrl = "http://127.0.0.1:$port/gw-secret-token-abc/v1"
        agents.secrets = { listOf(key) }
        handler = { req, _ ->
            error(500, "upstream failed at http://127.0.0.1:$port${req.path} for $key (see /gw-secret-token-abc/)")
        }
        val result = agents.run(rewriteJob())

        val shown = result.error!! + record()
        assertEquals(AgentStatus.FAILED, result.status)
        assertFalse(shown, shown.contains(key))
        assertFalse(shown, shown.contains("gw-secret-token-abc"))
        assertTrue(shown, shown.contains("http://127.0.0.1:$port"))
    }

    fun testAnUnreachableEndpointIsReportedWithoutItsPath() {
        server.stop(0)
        AcadusSettings.getInstance().state.httpEndpointBaseUrl = "http://127.0.0.1:$port/gw-secret-token-abc/v1"
        val result = agents.run(rewriteJob())
        assertEquals(AgentStatus.FAILED, result.status)
        assertTrue(result.engineUnavailable)
        assertFalse(result.error!!, result.error!!.contains("gw-secret-token-abc"))
        assertTrue(result.error!!, result.error!!.contains("not reachable"))
    }

    // --- refusals -------------------------------------------------------------------------------

    fun testAnAgenticJobIsRefusedWithTheReason() {
        val result = agents.run(agentic(role = AgentRole.PLAN))
        assertEquals(AgentStatus.FAILED, result.status)
        assertTrue(result.error!!, result.error!!.contains("openai-compatible") && result.error!!.contains("agentic"))
        assertTrue(requests.isEmpty())
    }

    fun testMissingKeyFailsAsEngineUnavailable() {
        engine.keyProvider = { null }
        val result = agents.run(rewriteJob())
        assertTrue(result.engineUnavailable)
        assertTrue(result.error!!, result.error!!.contains("API key"))
        assertTrue(requests.isEmpty())
    }

    fun testMissingOrInvalidEndpointFailsAsEngineUnavailable() {
        AcadusSettings.getInstance().state.httpEndpointBaseUrl = ""
        assertTrue(agents.run(rewriteJob()).error!!.contains("no endpoint is configured"))
        AcadusSettings.getInstance().state.httpEndpointBaseUrl = "ftp://example.org/v1"
        val result = agents.run(rewriteJob())
        assertTrue(result.engineUnavailable)
        assertTrue(result.error!!, result.error!!.contains("not a valid http or https URL"))
    }

    // --- check ----------------------------------------------------------------------------------

    fun testCheckAcceptsAnAnsweringEndpoint() {
        handler = { req, _ -> if (req.path == "/v1/models") Reply(200, "{}") else Reply(404) }
        val status = AgentEngines.check(OpenAiCompatibleEngine.ID)
        assertTrue(status.detail, status.available)
        assertEquals("Bearer $key", requests.single().authorization)
        assertFalse(status.detail.contains(key))
    }

    fun testCheckReportsARejectedKeyAndTolerates404() {
        handler = { _, _ -> Reply(401, "{}") }
        val rejected = AgentEngines.check(OpenAiCompatibleEngine.ID)
        assertFalse(rejected.available)
        assertTrue(rejected.detail, rejected.detail.contains("rejected the API key"))

        handler = { _, _ -> Reply(404) }
        assertTrue(AgentEngines.check(OpenAiCompatibleEngine.ID).available)
    }

    fun testCheckReportsMissingPiecesAndUnreachableEndpoints() {
        engine.keyProvider = { null }
        assertTrue(AgentEngines.check(OpenAiCompatibleEngine.ID).detail.contains("no API key"))
        assertTrue(engine.checkConnection("", key).detail.contains("no endpoint"))
        server.stop(0)
        val status = engine.checkConnection("http://127.0.0.1:$port/gw-secret-token-abc/v1", key)
        assertFalse(status.available)
        assertFalse(status.detail, status.detail.contains("gw-secret-token-abc") || status.detail.contains(key))
    }

    // --- AI rewrites over HTTP now run as jobs --------------------------------------------------

    private fun rewrite(sentence: String = "We reached 92% accuracy.", old: String = "92%", new: String = "95%"): String =
        com.intellij.openapi.application.ApplicationManager.getApplication().executeOnPooledThread<String> {
            project.getService(com.jetbrains.acadus.adapters.AiRewriteService::class.java).proposeRewrite(sentence, old, new)
        }.get()

    fun testTheHttpRewriteBackendRunsARewriteJobOnTheHttpEngine() {
        AcadusSettings.getInstance().state.aiBackend = com.jetbrains.acadus.settings.AiBackend.HTTP
        AcadusSettings.getInstance().state.agentRoles.clear()
        handler = { _, _ -> ok("We reached 95% accuracy on the test set.") }

        val result = rewrite()

        assertEquals("We reached 95% accuracy on the test set.", result)
        val req = requests.single()
        assertEquals("/v1/chat/completions", req.path)
        assertTrue(req.system!!.isNotBlank())
        assertEquals("400", req.json!!["max_tokens"]!!.jsonPrimitive.content)
        val record = record()
        assertTrue(record, record.contains("\"role\": \"rewrite\"") && record.contains("\"engine\": \"openai-compatible\""))
        assertTrue(record, record.contains("\"promptTemplateId\": \"rewrite.system\""))
    }

    fun testHttpRewriteDegradesToSubstitutionWhenTheEndpointFails() {
        AcadusSettings.getInstance().state.aiBackend = com.jetbrains.acadus.settings.AiBackend.HTTP
        AcadusSettings.getInstance().state.agentRoles.clear()
        handler = { _, _ -> error(500, "down") }
        assertEquals("We reached 95% accuracy.", rewrite())
        assertEquals(3, requests.size)
    }

    fun testHttpRewriteWithoutAKeyDegradesWithoutARequest() {
        AcadusSettings.getInstance().state.aiBackend = com.jetbrains.acadus.settings.AiBackend.HTTP
        AcadusSettings.getInstance().state.agentRoles.clear()
        engine.keyProvider = { null }
        val result = rewrite()
        assertEquals("We reached 95% accuracy.", result)
        assertTrue(requests.isEmpty())
    }
}
