package io.acadus.ui.page

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** Offsets into the document, in UTF-16 units. */
data class PageRange(val from: Int, val to: Int)

/** The envelope of the messages between a page and the IDE (`webview-ui/src/protocol.ts`), and checked reads of what is in it. */
object PageMessages {

    sealed interface Envelope {
        data class Request(val id: Long, val method: String, val params: JsonObject) : Envelope
        data class Notification(val name: String, val payload: JsonObject?) : Envelope
    }

    /** What the page sent, or null when it is not a message. Everything that comes from the page is untrusted. */
    fun parse(text: String, limit: Int): Envelope? {
        if (text.length > limit) return null
        val message = try {
            Json.parseToJsonElement(text).obj() ?: return null
        } catch (_: IllegalArgumentException) {
            return null
        }
        return when (message["type"].string()) {
            "request" -> {
                val id = (message["id"] as? JsonPrimitive)?.takeIf { !it.isString }?.content?.toLongOrNull() ?: return null
                Envelope.Request(id, message["method"].string() ?: return null, message["params"].obj() ?: JsonObject(emptyMap()))
            }
            "notify" -> Envelope.Notification(message["name"].string() ?: return null, message["payload"].obj())
            else -> null
        }
    }

    fun event(name: String, payload: JsonElement): JsonObject = buildJsonObject {
        put("type", "event")
        put("name", name)
        put("payload", payload)
    }

    fun response(id: Long, result: JsonElement): JsonObject = buildJsonObject {
        put("type", "response")
        put("id", id)
        put("ok", true)
        put("result", result)
    }

    fun failure(id: Long, message: String): JsonObject = buildJsonObject {
        put("type", "response")
        put("id", id)
        put("ok", false)
        put("error", buildJsonObject { put("message", message) })
    }

    /** The name of an undo step. */
    fun label(label: String, fallback: String): String =
        label.replace(Regex("""\s+"""), " ").trim().take(MAX_LABEL).ifEmpty { fallback }

    /** Text as documents have it. */
    fun lines(text: String): String = text.replace("\r\n", "\n").replace('\r', '\n')

    private const val MAX_LABEL = 80
}

internal fun JsonElement?.obj(): JsonObject? = this as? JsonObject
internal fun JsonElement?.string(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.content
internal fun JsonElement?.int(): Int? = (this as? JsonPrimitive)?.takeIf { !it.isString }?.content?.toIntOrNull()
internal fun JsonElement?.bool(): Boolean? =
    (this as? JsonPrimitive)?.takeIf { !it.isString }?.content?.toBooleanStrictOrNull()

internal fun JsonElement?.strings(limit: Int): List<String>? {
    val array = this as? JsonArray ?: return null
    if (array.size > limit) return null
    return array.map { it.string() ?: return null }
}

internal fun JsonElement?.range(): PageRange? {
    val value = obj() ?: return null
    val from = value["from"].int() ?: return null
    val to = value["to"].int() ?: return null
    return if (from >= 0 && to >= from) PageRange(from, to) else null
}

/** The ranges of a selection. Null for more than [limit] or for anything that is not a list; other shapes in it are left out. */
internal fun JsonElement?.ranges(limit: Int): List<PageRange>? =
    (this as? JsonArray)?.takeIf { it.size <= limit }?.mapNotNull { it.range() }
