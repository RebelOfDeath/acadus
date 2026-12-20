package com.jetbrains.acadus.agents.openai

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.diagnostic.thisLogger
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.agents.AgentCapability
import com.jetbrains.acadus.agents.AgentEngine
import com.jetbrains.acadus.agents.AgentEvent
import com.jetbrains.acadus.agents.AgentHandle
import com.jetbrains.acadus.agents.AgentJob
import com.jetbrains.acadus.agents.AgentKind
import com.jetbrains.acadus.agents.AgentOutput
import com.jetbrains.acadus.agents.AgentResult
import com.jetbrains.acadus.agents.AgentStatus
import com.jetbrains.acadus.agents.AgentUsage
import com.jetbrains.acadus.agents.CompletableAgentHandle
import com.jetbrains.acadus.agents.EngineStatus
import com.jetbrains.acadus.agents.SchemaPrompt
import com.jetbrains.acadus.settings.AcadusConfig
import com.jetbrains.acadus.settings.AcadusSettings
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import java.net.ConnectException
import java.net.URI
import java.net.UnknownHostException
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.net.http.HttpTimeoutException
import java.nio.channels.UnresolvedAddressException
import java.time.Duration
import java.util.concurrent.CancellationException
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Runs COMPLETION jobs against any endpoint that speaks the OpenAI chat-completions wire (OpenAI,
 * OpenRouter, a LiteLLM proxy, vLLM). It replaces the HTTP rewrite backend that existed before agent jobs.
 *
 * Connection: the base URL, model, request timeout and temperature come from the AI HTTP settings
 * (`acadus.ai.http.*` in a `.acadus/acadus.conf` file, else Settings), and the key from
 * [AcadusConfig.resolveApiKeyGlobal]. A model chosen for the role wins over the model setting.
 *
 * Structured output: a job with a JSON Schema asks for `response_format` `json_schema`. An endpoint
 * that answers 400 and names the format gets `json_object` next, and then plain text with the schema in
 * the system prompt. [AgentService][com.jetbrains.acadus.agents.AgentService] extracts and validates
 * the JSON whatever the rung. The rung that worked is remembered per endpoint and model until the IDE closes.
 * Two other 400 replies are repaired the same way: `max_tokens` is resent as `max_completion_tokens`,
 * and a model that rejects `temperature` is asked without it.
 *
 * 429 and 5xx replies are retried twice, after the `Retry-After` seconds when the reply names them.
 *
 * Nothing that leaves this class (results, events, the job record) holds the key or more of the URL than
 * its scheme, host and port: see [EndpointScrub].
 */
class OpenAiCompatibleEngine : AgentEngine {

    override val id: String = ID

    override val capabilities: Set<AgentCapability> = setOf(AgentCapability.COMPLETION, AgentCapability.STRUCTURED_OUTPUT)

    /** Where the key comes from. Tests replace it. */
    @Volatile
    internal var keyProvider: () -> String? = { runCatching { AcadusConfig.resolveApiKeyGlobal() }.getOrNull() }

    /** The pause before a retry when the reply names none. Tests shorten it. */
    @Volatile
    internal var retryDelayMs: Long = 2_000L

    /** A request timeout for jobs that set none, in place of the settings value. Tests shorten it. */
    @Volatile
    internal var defaultTimeoutMs: Long? = null

    /** What the engine needs to talk to the endpoint. */
    internal data class Connection(
        val baseUrl: String,
        val model: String,
        val apiKey: String,
        val temperature: Double,
        val timeoutMs: Long
    ) {
        // The key must not reach a log line or a message through a data class dump.
        override fun toString(): String = "Connection(endpoint=${EndpointScrub.publicEndpoint(baseUrl)}, model=$model)"
    }

    override fun check(executable: String?): EngineStatus = check(null as Project?)

    /** [check] with the endpoint [project]'s `.acadus/acadus.conf` file sets, when there is one. */
    fun check(project: Project?): EngineStatus = checkConnection(resolveBase(project), keyProvider().orEmpty())

    /**
     * Whether the endpoint at [baseUrl] answers with [apiKey]: a GET of `/models`. Any 2xx answer counts,
     * and so does 404 or 405, since many gateways have no listing. Public so Settings can check what was
     * typed and not yet saved.
     */
    fun checkConnection(baseUrl: String, apiKey: String): EngineStatus {
        if (parseBase(baseUrl) == null) return unavailable(
            if (baseUrl.isBlank()) "no endpoint is configured (Settings > Tools > Acadus, or acadus.ai.http.base-url in .acadus/acadus.conf)"
            else "the endpoint is not a valid http or https URL"
        )
        val shown = EndpointScrub.publicEndpoint(baseUrl)
        if (apiKey.isBlank()) {
            return unavailable("no API key is configured for $shown (set ACADUS_API_KEY or OPENAI_API_KEY, or enter it in Settings > Tools > Acadus)")
        }
        return try {
            val request = HttpRequest.newBuilder(URI(baseUrl.trim().trimEnd('/') + "/models"))
                .GET()
                .header("Authorization", "Bearer $apiKey")
                .timeout(Duration.ofSeconds(CHECK_TIMEOUT_S))
                .build()
            val status = client.send(request, HttpResponse.BodyHandlers.discarding()).statusCode()
            when {
                status in 200..299 -> EngineStatus(true, version = "openai-compatible ${shown.substringAfter("://")}", detail = "$shown answered and accepted the key")
                status == 404 || status == 405 -> EngineStatus(true, version = "openai-compatible ${shown.substringAfter("://")}", detail = "$shown answered (it has no model listing, so the key is untested)")
                status == 401 || status == 403 -> unavailable("$shown rejected the API key (HTTP $status)")
                else -> unavailable("$shown answered HTTP $status")
            }
        } catch (e: Exception) {
            unavailable(EndpointScrub.clean("$shown is not reachable: ${describe(e)}", baseUrl, apiKey))
        }
    }

    private fun unavailable(reason: String) = EngineStatus(available = false, reason = reason)

    override fun submit(job: AgentJob, resolvedModel: String?): AgentHandle = submit(job, resolvedModel, null)

    override fun submit(job: AgentJob, resolvedModel: String?, project: Project?): AgentHandle {
        val handle = CompletableAgentHandle(job.id)
        if (job.kind != AgentKind.COMPLETION) {
            handle.complete(AgentResult(AgentStatus.FAILED, error = "openai-compatible runs completion jobs only"))
            return handle
        }
        val connection = try {
            connectionFor(job, resolvedModel, project)
        } catch (e: MissingSetting) {
            handle.complete(AgentResult(AgentStatus.FAILED, error = e.message, engineUnavailable = true))
            return handle
        }
        val call = Call(connection, job, handle)
        handle.onCancel { call.cancel() }
        ApplicationManager.getApplication().executeOnPooledThread {
            try {
                handle.complete(call.run())
            } catch (e: Exception) {
                thisLogger().info("openai-compatible job ${job.id} failed: ${e.javaClass.simpleName}")
                handle.complete(AgentResult(AgentStatus.FAILED, error = EndpointScrub.clean("request failed: ${describe(e)}", connection.baseUrl, connection.apiKey)))
            }
        }
        return handle
    }

    private class MissingSetting(message: String) : Exception(message)

    private fun resolveBase(project: Project?): String {
        val settings = AcadusSettings.getInstance().state
        return project?.service<AcadusConfig>()?.resolveHttpBaseUrl(settings.httpEndpointBaseUrl) ?: settings.httpEndpointBaseUrl
    }

    private fun connectionFor(job: AgentJob, resolvedModel: String?, project: Project?): Connection {
        val settings = AcadusSettings.getInstance().state
        val config = project?.service<AcadusConfig>()
        val baseUrl = resolveBase(project).trim()
        if (parseBase(baseUrl) == null) {
            throw MissingSetting(
                if (baseUrl.isBlank()) "no endpoint is configured (Settings > Tools > Acadus, or acadus.ai.http.base-url in .acadus/acadus.conf)"
                else "the configured endpoint is not a valid http or https URL"
            )
        }
        val model = job.model?.trim()?.ifBlank { null }
            ?: resolvedModel?.trim()?.ifBlank { null }
            ?: (config?.resolveHttpModel(settings.httpModelName) ?: settings.httpModelName).trim()
        if (model.isBlank()) throw MissingSetting("no model is configured for ${EndpointScrub.publicEndpoint(baseUrl)} (Settings > Tools > Acadus)")
        val key = keyProvider()?.takeIf { it.isNotBlank() }
            ?: throw MissingSetting("no API key is configured for ${EndpointScrub.publicEndpoint(baseUrl)} (set ACADUS_API_KEY or OPENAI_API_KEY, or enter it in Settings > Tools > Acadus)")

        val temperature = runCatching { config?.aiTemperature() }.getOrNull() ?: DEFAULT_TEMPERATURE
        val timeoutMs = job.limits.timeoutMs?.plus(TIMEOUT_SLACK_MS)
            ?: defaultTimeoutMs
            ?: (runCatching { config?.aiRequestTimeoutSeconds() }.getOrNull() ?: DEFAULT_TIMEOUT_S) * 1000L
        return Connection(baseUrl, model, key, temperature, timeoutMs)
    }

    private fun parseBase(url: String): URI? {
        val uri = runCatching { URI(url.trim()) }.getOrNull() ?: return null
        return uri.takeIf { (it.scheme == "http" || it.scheme == "https") && !it.host.isNullOrBlank() }
    }

    /** The response formats, from the strongest guarantee to none. */
    private enum class Rung { JSON_SCHEMA, JSON_OBJECT, TEXT }

    /** What an endpoint taught us about a model. */
    private data class Quirks(
        @Volatile var rung: Rung = Rung.JSON_SCHEMA,
        @Volatile var tokenParam: String = "max_tokens",
        @Volatile var dropTemperature: Boolean = false
    )

    private class Rejected(val status: Int, val detail: String) : Exception(detail)

    /** One job's request loop. */
    private inner class Call(val connection: Connection, val job: AgentJob, val handle: CompletableAgentHandle) {
        private val cancelled = AtomicBoolean(false)
        private val wake = CountDownLatch(1)

        @Volatile
        private var inflight: CompletableFuture<*>? = null

        private val quirks = quirksFor(connection)
        private val shown = EndpointScrub.publicEndpoint(connection.baseUrl)

        fun cancel() {
            cancelled.set(true)
            inflight?.cancel(true)
            wake.countDown()
        }

        fun run(): AgentResult {
            val schema = job.output as? AgentOutput.JsonSchema
            var rung = if (schema == null) Rung.TEXT else quirks.rung
            var adjustments = 0
            while (true) {
                if (cancelled.get()) return AgentResult(AgentStatus.CANCELLED)
                val body = body(rung, schema)
                val response = try {
                    post(body)
                } catch (e: Rejected) {
                    if (adjustments++ >= MAX_ADJUSTMENTS) return failure(e)
                    val text = e.detail.lowercase()
                    when {
                        schema != null && rung != Rung.TEXT && e.status in FORMAT_STATUSES && FORMAT_WORDS.any { it in text } -> {
                            rung = if (rung == Rung.JSON_SCHEMA) Rung.JSON_OBJECT else Rung.TEXT
                            quirks.rung = rung
                        }
                        quirks.tokenParam == "max_tokens" && "max_completion_tokens" in text -> quirks.tokenParam = "max_completion_tokens"
                        !quirks.dropTemperature && "temperature" in text -> quirks.dropTemperature = true
                        else -> return failure(e)
                    }
                    continue
                } catch (e: CancellationException) {
                    return AgentResult(AgentStatus.CANCELLED)
                } catch (e: Exception) {
                    if (cancelled.get()) return AgentResult(AgentStatus.CANCELLED)
                    return unreachable(e)
                }
                return read(response)
            }
        }

        private fun body(rung: Rung, schema: AgentOutput.JsonSchema?): JsonObject {
            val system = when (rung) {
                Rung.JSON_SCHEMA -> job.systemPrompt
                else -> SchemaPrompt.append(job.systemPrompt, job)
            }
            return buildJsonObject {
                put("model", connection.model)
                put("messages", buildJsonArray {
                    if (!system.isNullOrBlank()) add(buildJsonObject { put("role", "system"); put("content", system) })
                    add(buildJsonObject { put("role", "user"); put("content", job.prompt) })
                })
                job.limits.maxOutputTokens?.let { put(quirks.tokenParam, it) }
                if (!quirks.dropTemperature) put("temperature", connection.temperature)
                if (schema != null) {
                    when (rung) {
                        Rung.JSON_SCHEMA -> putJsonObject("response_format") {
                            put("type", "json_schema")
                            putJsonObject("json_schema") {
                                put("name", "result")
                                put("strict", false)
                                put("schema", cleanSchema(schema.parsed()))
                            }
                        }
                        Rung.JSON_OBJECT -> putJsonObject("response_format") { put("type", "json_object") }
                        Rung.TEXT -> Unit
                    }
                }
            }
        }

        /** One request with the retries for 429 and 5xx. Throws [Rejected] for a 4xx the caller may repair. */
        private fun post(body: JsonObject): HttpResponse<String> {
            val builder = HttpRequest.newBuilder(URI(connection.baseUrl.trimEnd('/') + "/chat/completions"))
                .version(HttpClient.Version.HTTP_1_1)
                .POST(HttpRequest.BodyPublishers.ofString(body.toString()))
                .header("Content-Type", "application/json")
                .header("Authorization", "Bearer ${connection.apiKey}")
                .timeout(Duration.ofMillis(connection.timeoutMs))
            if (connection.baseUrl.contains("openrouter.ai")) {
                builder.header("HTTP-Referer", "https://github.com/jetbrains/acadus")
                builder.header("X-Title", "Acadus")
            }
            val request = builder.build()

            var attempt = 0
            while (true) {
                attempt++
                val future = client.sendAsync(request, HttpResponse.BodyHandlers.ofString())
                inflight = future
                if (cancelled.get()) future.cancel(true)
                val response = try {
                    future.get()
                } catch (e: ExecutionException) {
                    throw e.cause ?: e
                }
                val status = response.statusCode()
                if (status in 200..299) return response
                if ((status == 429 || status in 500..599) && attempt <= MAX_RETRIES) {
                    if (!pause(retryDelay(response))) throw CancellationException()
                    continue
                }
                if (status in 400..499 && status != 401 && status != 403 && status != 429) {
                    throw Rejected(status, errorMessage(response.body()))
                }
                throw HttpFailure(status, errorMessage(response.body()))
            }
        }

        private fun retryDelay(response: HttpResponse<String>): Long {
            val named = response.headers().firstValue("Retry-After").orElse(null)?.trim()?.toLongOrNull()
            if (named != null) return (named * 1000).coerceIn(0, MAX_RETRY_AFTER_MS)
            return retryDelayMs + (Math.random() * retryDelayMs / 2).toLong()
        }

        /** Sleeps unless the job is cancelled meanwhile. False when it was. */
        private fun pause(ms: Long): Boolean = !wake.await(ms, TimeUnit.MILLISECONDS)

        private fun read(response: HttpResponse<String>): AgentResult {
            val root = runCatching { Json.parseToJsonElement(response.body()) }.getOrNull() as? JsonObject
                ?: return AgentResult(AgentStatus.FAILED, error = "$shown answered with something that is not JSON")
            val choice = (root["choices"] as? JsonArray)?.firstOrNull() as? JsonObject
                ?: return AgentResult(AgentStatus.FAILED, error = "$shown answered without any choice")
            val message = choice["message"] as? JsonObject
            val text = contentOf(message?.get("content"))
            val usage = usageOf(root, response)
            usage?.let { handle.emit(AgentEvent.UsageUpdate(it)) }
            if (text.isNullOrBlank()) {
                val refusal = (message?.get("refusal") as? JsonPrimitive)?.contentOrNull
                val why = if (!refusal.isNullOrBlank()) "the model declined: ${clean(refusal)}" else "the reply was empty"
                return AgentResult(AgentStatus.FAILED, error = "$shown: $why", usage = usage)
            }
            handle.emit(AgentEvent.Text(text))
            return AgentResult(AgentStatus.SUCCEEDED, text = text, usage = usage)
        }

        private fun usageOf(root: JsonObject, response: HttpResponse<String>): AgentUsage? {
            val usage = root["usage"] as? JsonObject
            val cost = response.headers().firstValue(COST_HEADER).orElse(null)?.toDoubleOrNull()
            val input = (usage?.get("prompt_tokens") as? JsonPrimitive)?.longOrNull
            val output = (usage?.get("completion_tokens") as? JsonPrimitive)?.longOrNull
            if (input == null && output == null && cost == null) return null
            return AgentUsage(inputTokens = input, outputTokens = output, costUsd = cost, turns = 1)
        }

        private fun clean(text: String) = EndpointScrub.clean(text, connection.baseUrl, connection.apiKey)

        private fun failure(e: Exception): AgentResult = when (e) {
            is Rejected -> AgentResult(AgentStatus.FAILED, error = "$shown rejected the request (HTTP ${e.status}): ${clean(e.detail)}")
            is HttpFailure -> when (e.status) {
                401, 403 -> AgentResult(
                    AgentStatus.FAILED, engineUnavailable = true,
                    error = "$shown rejected the API key (HTTP ${e.status})"
                )
                429 -> AgentResult(AgentStatus.FAILED, error = "$shown is rate limiting requests (HTTP 429) and kept doing so after $MAX_RETRIES retries")
                else -> AgentResult(AgentStatus.FAILED, error = "$shown answered HTTP ${e.status}: ${clean(e.detail)}")
            }
            else -> unreachable(e)
        }

        private fun unreachable(e: Throwable): AgentResult {
            val cause = e as? Exception ?: return AgentResult(AgentStatus.FAILED, error = "request failed")
            val noConnection = cause is ConnectException || cause is UnknownHostException || cause is UnresolvedAddressException
            return when {
                cause is HttpTimeoutException -> AgentResult(
                    AgentStatus.FAILED, error = "$shown gave no reply within ${duration(connection.timeoutMs)}"
                )
                noConnection -> AgentResult(
                    AgentStatus.FAILED, engineUnavailable = true, error = "$shown is not reachable (${cause.javaClass.simpleName})"
                )
                cause is HttpFailure -> failure(cause)
                else -> AgentResult(AgentStatus.FAILED, error = clean("request to $shown failed: ${describe(cause)}"))
            }
        }
    }

    private class HttpFailure(val status: Int, val detail: String) : Exception(detail)

    companion object {
        const val ID = "openai-compatible"

        private const val COST_HEADER = "x-litellm-response-cost"
        private const val DEFAULT_TEMPERATURE = 0.2
        private const val DEFAULT_TIMEOUT_S = 60
        private const val CHECK_TIMEOUT_S = 15L
        private const val TIMEOUT_SLACK_MS = 5_000L
        private const val MAX_RETRIES = 2
        private const val MAX_ADJUSTMENTS = 6
        private const val MAX_RETRY_AFTER_MS = 30_000L
        private val FORMAT_STATUSES = setOf(400, 404, 422)
        private val FORMAT_WORDS = listOf("response_format", "json_schema", "json_object", "structured output", "json mode")

        private val client: HttpClient by lazy {
            HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).version(HttpClient.Version.HTTP_1_1).build()
        }

        private val remembered = ConcurrentHashMap<String, Quirks>()

        private fun quirksFor(connection: Connection): Quirks =
            remembered.computeIfAbsent("${EndpointScrub.publicEndpoint(connection.baseUrl)}|${connection.model}") { Quirks() }

        /** Forgets what endpoints taught the engine. For tests. */
        internal fun forgetEndpoints() = remembered.clear()

        /** The rung (`json_schema`, `json_object` or `text`) remembered for an endpoint and model, if any request ran. */
        internal fun rememberedFormat(baseUrl: String, model: String): String? =
            remembered["${EndpointScrub.publicEndpoint(baseUrl)}|$model"]?.rung?.name?.lowercase()

        private fun duration(ms: Long): String = if (ms < 1000) "$ms ms" else "${ms / 1000} seconds"

        private fun describe(e: Throwable): String = e.message?.takeIf { it.isNotBlank() } ?: e.javaClass.simpleName

        private fun contentOf(content: JsonElement?): String? = when (content) {
            null, JsonNull -> null
            is JsonPrimitive -> content.contentOrNull
            is JsonArray -> content.mapNotNull { (it as? JsonObject)?.get("text")?.jsonPrimitive?.contentOrNull }.joinToString("").ifEmpty { null }
            else -> null
        }

        /** The message of an API error: `{"error":{"message":...}}`, `{"error":"..."}`, `{"message":...}`, else the start of the body. */
        internal fun errorMessage(body: String?): String {
            val text = body.orEmpty().trim()
            val root = runCatching { Json.parseToJsonElement(text) }.getOrNull() as? JsonObject
            val error = root?.get("error")
            val message = when (error) {
                is JsonObject -> error["message"]?.jsonPrimitive?.contentOrNull
                is JsonPrimitive -> error.contentOrNull
                else -> root?.get("message")?.jsonPrimitive?.contentOrNull
            }
            return (message ?: text).take(MESSAGE_LIMIT).ifBlank { "no message" }
        }

        private const val MESSAGE_LIMIT = 400

        /** The schema without the keywords endpoints refuse to see at the top level. */
        private fun cleanSchema(schema: JsonElement?): JsonElement {
            val obj = schema as? JsonObject ?: return buildJsonObject { }
            return JsonObject(obj.filterKeys { it !in META_KEYS })
        }

        private val META_KEYS = setOf("\$schema", "\$id")
    }
}
