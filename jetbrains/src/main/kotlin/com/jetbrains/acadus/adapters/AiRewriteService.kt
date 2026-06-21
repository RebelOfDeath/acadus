package com.jetbrains.acadus.adapters

import com.intellij.credentialStore.CredentialAttributes
import com.intellij.credentialStore.generateServiceName
import com.intellij.ide.passwordSafe.PasswordSafe
import com.intellij.openapi.components.Service
import com.intellij.openapi.diagnostic.thisLogger
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.settings.AcadusSettings
import com.jetbrains.acadus.settings.AiBackend
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URI

@Service(Service.Level.PROJECT)
class AiRewriteService(private val project: Project) {

    companion object {
        private const val CREDENTIAL_KEY = "acadus.ai.apiKey"

        private val systemPrompt: String by lazy {
            AiRewriteService::class.java.getResourceAsStream("/prompts/rewrite_system.txt")
                ?.bufferedReader()?.readText()
                ?: "Rewrite the sentence with the new value."
        }
    }

    fun proposeRewrite(sentence: String, oldValue: String, newValue: String): String {
        return proposeRewrite(sentence, oldValue, newValue, isLaTeX = false)
    }

    fun proposeRewrite(sentence: String, oldValue: String, newValue: String, isLaTeX: Boolean): String {
        if (isLaTeX) {
            return proposeRewriteWithLaTeXProtection(sentence, oldValue, newValue)
        }

        val settings = AcadusSettings.getInstance().state
        return when (settings.aiBackend) {
            AiBackend.NONE -> noOpRewrite(sentence, oldValue, newValue)
            AiBackend.HTTP -> httpRewrite(sentence, oldValue, newValue, settings)
                ?: noOpRewrite(sentence, oldValue, newValue)
            AiBackend.JETBRAINS_AI -> jetbrainsAiRewrite(sentence, oldValue, newValue)
                ?: noOpRewrite(sentence, oldValue, newValue)
        }
    }

    private fun proposeRewriteWithLaTeXProtection(sentence: String, oldValue: String, newValue: String): String {
        val protected = com.jetbrains.acadus.engine.latex.LaTeXRewriteProtector.protect(sentence)

        if (protected.isFullyMath) {
            return noOpRewrite(sentence, oldValue, newValue)
        }

        val settings = AcadusSettings.getInstance().state
        val maskedResult = when (settings.aiBackend) {
            AiBackend.NONE -> noOpRewrite(protected.masked, oldValue, newValue)
            AiBackend.HTTP -> httpRewrite(protected.masked, oldValue, newValue, settings)
                ?: noOpRewrite(protected.masked, oldValue, newValue)
            AiBackend.JETBRAINS_AI -> jetbrainsAiRewrite(protected.masked, oldValue, newValue)
                ?: noOpRewrite(protected.masked, oldValue, newValue)
        }

        return com.jetbrains.acadus.engine.latex.LaTeXRewriteProtector.restore(maskedResult, protected.spans)
    }

    fun isAvailable(): Boolean {
        val settings = AcadusSettings.getInstance().state
        return when (settings.aiBackend) {
            AiBackend.NONE -> true
            AiBackend.HTTP -> settings.httpEndpointBaseUrl.isNotBlank()
            AiBackend.JETBRAINS_AI -> isJetBrainsAiAvailable()
        }
    }

    private fun noOpRewrite(sentence: String, oldValue: String, newValue: String): String {
        return sentence.replace(oldValue, newValue)
    }

    private fun httpRewrite(
        sentence: String,
        oldValue: String,
        newValue: String,
        settings: AcadusSettings.State
    ): String? {
        val baseUrl = settings.httpEndpointBaseUrl.trimEnd('/')
        if (baseUrl.isBlank()) return null

        val apiKey = retrieveApiKey() ?: return null
        val model = settings.httpModelName.ifBlank { "default" }

        val userPrompt = buildString {
            append("Original sentence: $sentence\n")
            append("Old value: $oldValue\n")
            append("New value: $newValue\n")
            append("Rewrite the sentence.")
        }

        val requestBody = """
            {
                "model": "$model",
                "messages": [
                    {"role": "system", "content": ${escapeJson(systemPrompt)}},
                    {"role": "user", "content": ${escapeJson(userPrompt)}}
                ],
                "max_tokens": 256,
                "temperature": 0.3
            }
        """.trimIndent()

        return try {
            val url = URI("$baseUrl/v1/chat/completions").toURL()
            val conn = url.openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.setRequestProperty("Content-Type", "application/json")
            conn.setRequestProperty("Authorization", "Bearer $apiKey")
            conn.doOutput = true
            conn.connectTimeout = 30_000
            conn.readTimeout = 60_000

            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(requestBody) }

            if (conn.responseCode == 200) {
                val response = conn.inputStream.bufferedReader().readText()
                extractContent(response)
            } else {
                thisLogger().warn("AI rewrite HTTP error: ${conn.responseCode}")
                null
            }
        } catch (e: Exception) {
            thisLogger().warn("AI rewrite failed", e)
            null
        }
    }

    private fun jetbrainsAiRewrite(sentence: String, oldValue: String, newValue: String): String? {
        return if (isJetBrainsAiAvailable()) {
            null
        } else {
            null
        }
    }

    private fun isJetBrainsAiAvailable(): Boolean {
        return try {
            Class.forName("com.intellij.ai.AIManager")
            true
        } catch (_: ClassNotFoundException) {
            false
        }
    }

    private fun retrieveApiKey(): String? {
        val attributes = CredentialAttributes(generateServiceName("Acadus", CREDENTIAL_KEY))
        return PasswordSafe.instance.getPassword(attributes)
    }

    private fun escapeJson(s: String): String {
        val escaped = s.replace("\\", "\\\\")
            .replace("\"", "\\\"")
            .replace("\n", "\\n")
            .replace("\r", "\\r")
            .replace("\t", "\\t")
        return "\"$escaped\""
    }

    private fun extractContent(jsonResponse: String): String? {
        return try {
            val contentRegex = """"content"\s*:\s*"((?:[^"\\]|\\.)*)"""".toRegex()
            val match = contentRegex.findAll(jsonResponse).lastOrNull()
            match?.groupValues?.get(1)
                ?.replace("\\n", "\n")
                ?.replace("\\\"", "\"")
                ?.replace("\\\\", "\\")
                ?.trim()
        } catch (_: Exception) {
            null
        }
    }
}
