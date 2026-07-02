package com.jetbrains.acadus.adapters.ai

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.diagnostic.thisLogger
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration

// --- DTO types ---

@Serializable
private data class ChatMessage(val role: String, val content: String)

@Serializable
private data class ChatRequest(
    val model: String,
    val messages: List<ChatMessage>,
    @SerialName("max_tokens") val maxTokens: Int,
    val temperature: Double
)

@Serializable
private data class ChatChoice(val message: ChatMessage)

@Serializable
private data class ChatResponse(val choices: List<ChatChoice> = emptyList())

@Serializable
private data class ApiError(val error: ApiErrorDetail? = null)

@Serializable
private data class ApiErrorDetail(val message: String? = null)

// Matches a leading code fence: optional language tag, optional newline
private val FENCE_LEADING = Regex("""^```[a-zA-Z]*\n?""")
private val FENCE_TRAILING = Regex("""```\s*$""")

/**
 * Generic OpenAI-compatible HTTP backend.
 *
 * Works with OpenAI, OpenRouter, Azure (with appropriate base URL), or any other provider
 * that implements the `/chat/completions` endpoint.
 */
class OpenAiHttpBackend(
    private val baseUrl: String,
    private val model: String,
    private val apiKey: String,
    private val systemPrompt: String,
    private val timeoutSeconds: Int = 60,
    private val temperature: Double = 0.2,
    private val maxTokens: Int = 400
) : RewriteBackend {

    private val json = Json { ignoreUnknownKeys = true }

    private val client: HttpClient by lazy {
        HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .build()
    }

    override fun isAvailable(): Boolean = baseUrl.isNotBlank() && model.isNotBlank() && apiKey.isNotBlank()

    override fun propose(maskedSentence: String, oldValue: String, newValue: String, context: String?): RewriteOutcome {
        ApplicationManager.getApplication().assertIsNonDispatchThread()

        val userMessage = buildString {
            // R3: include paragraph context read-only when provided
            if (!context.isNullOrBlank()) {
                appendLine("Surrounding paragraph (read-only context): $context")
                appendLine()
            }
            appendLine("Original sentence: $maskedSentence")
            appendLine("Old value: $oldValue")
            appendLine("New value: $newValue")
            append("Rewrite the sentence.")
        }

        val requestBody = json.encodeToString(
            ChatRequest(
                model = model,
                messages = listOf(
                    ChatMessage("system", systemPrompt),
                    ChatMessage("user", userMessage)
                ),
                maxTokens = maxTokens,
                temperature = temperature
            )
        )

        val url = baseUrl.trimEnd('/') + "/chat/completions"
        val isOpenRouter = baseUrl.contains("openrouter.ai")

        return try {
            val requestBuilder = HttpRequest.newBuilder(URI(url))
                .POST(HttpRequest.BodyPublishers.ofString(requestBody))
                .header("Content-Type", "application/json")
                .header("Authorization", "Bearer $apiKey")
                .timeout(Duration.ofSeconds(timeoutSeconds.toLong()))

            // OpenRouter recommends these attribution headers
            if (isOpenRouter) {
                requestBuilder.header("HTTP-Referer", "https://github.com/jetbrains/acadus")
                requestBuilder.header("X-Title", "Acadus")
            }

            val request = requestBuilder.build()
            val response = client.send(request, HttpResponse.BodyHandlers.ofString())

            when {
                response.statusCode() == 200 -> parseAndValidate(response.body(), maskedSentence, newValue)
                // N6: retry 429 (rate limit) and 5xx (server errors) with jittered back-off
                response.statusCode() == 429 || response.statusCode() in 500..599 -> {
                    Thread.sleep(2000 + (Math.random() * 1000).toLong())
                    val retry = client.send(request, HttpResponse.BodyHandlers.ofString())
                    if (retry.statusCode() == 200) parseAndValidate(retry.body(), maskedSentence, newValue)
                    else degrade(maskedSentence, oldValue, newValue, "HTTP ${retry.statusCode()}")
                }
                else -> {
                    val errorMsg = runCatching {
                        json.decodeFromString<ApiError>(response.body()).error?.message
                    }.getOrNull() ?: "HTTP ${response.statusCode()}"
                    degrade(maskedSentence, oldValue, newValue, errorMsg)
                }
            }
        } catch (e: Exception) {
            thisLogger().warn("OpenAI-compatible backend request failed", e)
            degrade(maskedSentence, oldValue, newValue, e.message ?: "request failed")
        }
    }

    private fun parseAndValidate(body: String, maskedSentence: String, newValue: String): RewriteOutcome {
        val raw = runCatching {
            json.decodeFromString<ChatResponse>(body)
                .choices.firstOrNull()?.message?.content
        }.getOrNull()?.trim()

        // N6: strip surrounding quotes and code fences properly with regex
        val reply = raw
            ?.removePrefix("\"")?.removeSuffix("\"")
            ?.let { FENCE_LEADING.replace(it, "") }
            ?.let { FENCE_TRAILING.replace(it, "") }
            ?.trim()

        if (reply.isNullOrBlank()) {
            return RewriteOutcome.Degraded(maskedSentence, "model returned empty reply")
        }

        if (!reply.contains(newValue)) {
            return RewriteOutcome.Degraded(maskedSentence, "model omitted the new value")
        }

        val sentinelPattern = Regex("""⟦[A-Z]\d+⟧""")
        val inputSentinels = sentinelPattern.findAll(maskedSentence).map { it.value }.toSet()
        val outputSentinels = sentinelPattern.findAll(reply).map { it.value }.toSet()
        val missing = inputSentinels - outputSentinels
        if (missing.isNotEmpty()) {
            return RewriteOutcome.Degraded(maskedSentence, "model dropped sentinels: ${missing.joinToString()}")
        }

        return RewriteOutcome.Proposed(reply)
    }

    // N6: degrade replaces only the first occurrence; when absent returns sentence unchanged
    private fun degrade(maskedSentence: String, oldValue: String, newValue: String, reason: String): RewriteOutcome {
        val replaced = if (maskedSentence.contains(oldValue)) {
            maskedSentence.replaceFirst(oldValue, newValue)
        } else {
            maskedSentence
        }
        return RewriteOutcome.Degraded(replaced, reason)
    }
}
