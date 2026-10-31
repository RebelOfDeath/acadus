package com.jetbrains.acadus.adapters.kb

import com.intellij.execution.configurations.GeneralCommandLine
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put
import java.io.BufferedReader
import java.io.BufferedWriter
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * A minimal MCP client for `acadus-kb serve mcp` on stdio: initialize, then `tools/call`. acadus-kb
 * has no command that files an `ideation-edit` or `ideation-suggest` proposal (`ideation edit`
 * changes an idea at once), so the plugin files them through the same MCP tools an agent uses,
 * `idea_edit` and `idea_suggest`. Both only file proposals for a person to decide.
 */
class AcadusKbMcpClient(private val command: GeneralCommandLine, private val timeoutMs: Long = 60_000) : AutoCloseable {

    class McpException(message: String) : Exception(message)

    private val json = Json { ignoreUnknownKeys = true }
    private val ids = AtomicInteger(1)
    private val lines = LinkedBlockingQueue<String>()
    private var process: Process? = null
    private var writer: BufferedWriter? = null

    fun start() {
        val started = try {
            command.createProcess()
        } catch (e: Exception) {
            throw McpException("acadus-kb serve mcp did not start: ${e.message}")
        }
        process = started
        writer = BufferedWriter(OutputStreamWriter(started.outputStream, Charsets.UTF_8))
        val reader = BufferedReader(InputStreamReader(started.inputStream, Charsets.UTF_8))
        Thread({
            try {
                while (true) lines.put(reader.readLine() ?: break)
            } catch (_: Exception) {
            }
            lines.put(EOF)
        }, "acadus-kb-mcp-reader").apply { isDaemon = true }.start()
        request("initialize", buildJsonObject {
            put("protocolVersion", "2024-11-05")
            put("capabilities", JsonObject(emptyMap()))
            put("clientInfo", buildJsonObject { put("name", "acadus-plugin"); put("version", "1") })
        })
        send(buildJsonObject { put("jsonrpc", "2.0"); put("method", "notifications/initialized") })
    }

    /** Calls [tool] and returns the JSON object in its text result; throws [McpException] on an error result. */
    fun callTool(tool: String, arguments: JsonObject): JsonObject {
        val result = request("tools/call", buildJsonObject { put("name", tool); put("arguments", arguments) }) as? JsonObject
            ?: throw McpException("acadus-kb answered $tool with no result")
        val text = ((result["content"] as? JsonArray)?.firstOrNull() as? JsonObject)?.get("text")?.let { (it as? JsonPrimitive)?.contentOrNull }.orEmpty()
        val parsed = runCatching { json.parseToJsonElement(text) as? JsonObject }.getOrNull()
        val isError = (result["isError"] as? JsonPrimitive)?.booleanOrNull == true
        if (isError || (parsed != null && (parsed["status"] as? JsonPrimitive)?.contentOrNull == "failure")) {
            val reason = parsed?.let { (it["error"] as? JsonPrimitive)?.contentOrNull ?: (it["reason"] as? JsonPrimitive)?.contentOrNull }
            throw McpException(reason ?: text.ifBlank { "$tool failed" })
        }
        return parsed ?: throw McpException("acadus-kb answered $tool with text that is not JSON")
    }

    private fun send(message: JsonObject) {
        val w = writer ?: throw McpException("the MCP session is not open")
        try {
            w.write(message.toString())
            w.write("\n")
            w.flush()
        } catch (e: Exception) {
            throw McpException("could not write to acadus-kb serve mcp: ${e.message}")
        }
    }

    private fun request(method: String, params: JsonObject): JsonElement? {
        val id = ids.getAndIncrement()
        send(buildJsonObject { put("jsonrpc", "2.0"); put("id", id); put("method", method); put("params", params) })
        val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs)
        while (true) {
            val left = deadline - System.nanoTime()
            val line = lines.poll(maxOf(left, 0), TimeUnit.NANOSECONDS) ?: throw McpException("acadus-kb serve mcp did not answer $method in time")
            if (line === EOF || line == EOF) throw McpException("acadus-kb serve mcp ended before it answered $method")
            val message = runCatching { json.parseToJsonElement(line) as? JsonObject }.getOrNull() ?: continue
            if ((message["id"] as? JsonPrimitive)?.contentOrNull != id.toString()) continue
            (message["error"] as? JsonObject)?.let { error ->
                throw McpException((error["message"] as? JsonPrimitive)?.contentOrNull ?: "$method failed")
            }
            return message["result"]
        }
    }

    override fun close() {
        runCatching { writer?.close() }
        process?.let { p ->
            runCatching {
                if (!p.waitFor(2, TimeUnit.SECONDS)) p.destroy()
                if (!p.waitFor(2, TimeUnit.SECONDS)) p.destroyForcibly()
            }
        }
    }

    private companion object {
        const val EOF = "\u0000eof"
    }
}
