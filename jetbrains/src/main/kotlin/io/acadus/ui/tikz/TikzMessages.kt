package io.acadus.ui.tikz

import io.acadus.engine.tikz.TikzAsset
import io.acadus.engine.tikz.TikzGraphicsService
import io.acadus.engine.tikz.TikzIconSearch
import io.acadus.engine.tikz.TikzIconStatus
import io.acadus.engine.tikz.TikzTex
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

/**
 * The messages of `webview-ui/src/tikz/protocol.ts`, read and written. Everything that comes from the page is
 * untrusted: [parse] returns only messages whose shape is the protocol's.
 */
object TikzMessages {

    /** Base64 of the largest image, with room for the rest of the message. */
    const val MAX_MESSAGE_CHARS = TikzGraphicsService.MAX_IMAGE_BYTES / 3 * 4 + 64 * 1024

    private const val MAX_NAMES = 200
    private const val MAX_LABEL = 80
    private const val MAX_QUERY = 200
    private val EXPORT_FORMATS = setOf("pdf", "svg", "png", "tex")

    data class Range(val from: Int, val to: Int)

    data class Settings(val snap: Boolean, val grid: Boolean, val autoPreview: Boolean)

    sealed interface Request {
        data class ApplyChange(val baseVersion: Int, val range: Range, val text: String, val label: String) : Request
        data class LoadGraphics(val names: List<String>) : Request
        data class ImportImage(val name: String, val dataBase64: String) : Request
        data object PickImages : Request
        data class ImportUris(val uris: List<String>) : Request
        data object RenderPreview : Request
        data class AddLibraries(val libraries: List<String>) : Request
        data class ExportPicture(val format: String) : Request
        data object IconStatus : Request
        data class SearchIcons(val query: String) : Request
        data class SetOnlineIcons(val online: Boolean) : Request
        data class ChangeIconPack(val id: String, val installed: Boolean) : Request

        /** A request with a method or parameters this host does not take. */
        data class Refused(val reason: String) : Request
    }

    sealed interface Message {
        data class Call(val id: Long, val request: Request) : Message
        data object Ready : Message
        data class Selection(val ranges: List<Range>) : Message
        data class OpenSource(val range: Range?) : Message
        data class Figure(val index: Int) : Message
        data object Undo : Message
        data object Redo : Message
        data class SetSettings(val settings: Settings) : Message
        data class Error(val message: String) : Message

        /** Not part of the protocol: this host's own script says whether a field that takes typing has the focus. */
        data class TextFocus(val field: Boolean) : Message
    }

    private fun JsonElement?.obj(): JsonObject? = this as? JsonObject
    private fun JsonElement?.string(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.content
    private fun JsonElement?.int(): Int? = (this as? JsonPrimitive)?.takeIf { !it.isString }?.content?.toIntOrNull()
    private fun JsonElement?.bool(): Boolean? =
        (this as? JsonPrimitive)?.takeIf { !it.isString }?.content?.toBooleanStrictOrNull()

    private fun JsonElement?.strings(limit: Int): List<String>? {
        val array = this as? JsonArray ?: return null
        if (array.size > limit) return null
        return array.map { it.string() ?: return null }
    }

    private fun JsonElement?.range(): Range? {
        val value = obj() ?: return null
        val from = value["from"].int() ?: return null
        val to = value["to"].int() ?: return null
        return if (from >= 0 && to >= from) Range(from, to) else null
    }

    fun parse(text: String): Message? {
        if (text.length > MAX_MESSAGE_CHARS) return null
        val message = try {
            Json.parseToJsonElement(text).obj() ?: return null
        } catch (_: IllegalArgumentException) {
            return null
        }
        return when (message["type"].string()) {
            "request" -> {
                val id = (message["id"] as? JsonPrimitive)?.takeIf { !it.isString }?.content?.toLongOrNull() ?: return null
                val method = message["method"].string() ?: return null
                Message.Call(id, request(method, message["params"].obj() ?: JsonObject(emptyMap())))
            }
            "notify" -> notification(message["name"].string() ?: return null, message["payload"].obj())
            else -> null
        }
    }

    private fun request(method: String, params: JsonObject): Request {
        val bad = Request.Refused("The editor sent a $method request that cannot be carried out.")
        return when (method) {
            "applyChange" -> {
                val base = params["baseVersion"].int()
                val range = params["range"].range()
                val text = params["text"].string()
                val label = params["label"].string()
                if (base == null || range == null || text == null || label == null) {
                    Request.Refused("The editor sent a change that cannot be made.")
                } else {
                    val name = label.replace(Regex("""\s+"""), " ").trim().take(MAX_LABEL).ifEmpty { "Edit diagram" }
                    Request.ApplyChange(base, range, text.replace("\r\n", "\n").replace('\r', '\n'), name)
                }
            }
            "loadGraphics" -> params["names"].strings(Int.MAX_VALUE)?.let { Request.LoadGraphics(it.take(MAX_NAMES)) } ?: bad
            "importImage" -> {
                val name = params["name"].string()
                val data = params["dataBase64"].string()
                if (name == null || data == null) Request.Refused("The editor sent no image.") else Request.ImportImage(name, data)
            }
            "pickImages" -> Request.PickImages
            "importUris" -> params["uris"].strings(MAX_NAMES)?.let { Request.ImportUris(it) }
                ?: Request.Refused("The editor sent no files.")
            "renderPreview" -> Request.RenderPreview
            "addLibraries" -> params["libraries"].strings(MAX_NAMES)
                ?.takeIf { names -> names.all { TikzTex.LIBRARY_NAME.matches(it) } }
                ?.let { Request.AddLibraries(it) } ?: bad
            "exportPicture" -> params["format"].string()?.takeIf { it in EXPORT_FORMATS }?.let { Request.ExportPicture(it) } ?: bad
            "iconStatus" -> Request.IconStatus
            "searchIcons" -> params["query"].string()?.let { Request.SearchIcons(it.take(MAX_QUERY)) } ?: bad
            "setOnlineIcons" -> params["online"].bool()?.let { Request.SetOnlineIcons(it) } ?: bad
            "changeIconPack" -> {
                val pack = params["id"].string()
                val installed = params["installed"].bool()
                if (pack == null || installed == null) bad else Request.ChangeIconPack(pack, installed)
            }
            else -> Request.Refused("This IDE does not offer $method.")
        }
    }

    private fun notification(name: String, payload: JsonObject?): Message? = when (name) {
        "ready" -> Message.Ready
        "textFocus" -> payload?.get("field").bool()?.let { Message.TextFocus(it) }
        "undo" -> Message.Undo
        "redo" -> Message.Redo
        "selection" -> (payload?.get("ranges") as? JsonArray)
            ?.takeIf { it.size <= MAX_NAMES }
            ?.map { it.range() }
            ?.let { ranges -> Message.Selection(ranges.filterNotNull()) }
        "openSource" -> Message.OpenSource(payload?.get("range").range())
        "figure" -> payload?.get("index").int()?.takeIf { it >= 0 }?.let { Message.Figure(it) }
        "setSettings" -> {
            val snap = payload?.get("snap").bool()
            val grid = payload?.get("grid").bool()
            val autoPreview = payload?.get("autoPreview").bool()
            if (snap == null || grid == null || autoPreview == null) null
            else Message.SetSettings(Settings(snap, grid, autoPreview))
        }
        "error" -> payload?.get("message").string()?.let { Message.Error(it.take(2000)) }
        else -> null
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

    fun settings(settings: Settings): JsonObject = buildJsonObject {
        put("snap", settings.snap)
        put("grid", settings.grid)
        put("autoPreview", settings.autoPreview)
    }

    fun asset(asset: TikzAsset): JsonObject = buildJsonObject {
        when (asset) {
            is TikzAsset.Resolved -> {
                put("status", "resolved")
                put("mimeType", asset.mimeType)
                put("dataBase64", asset.dataBase64)
                put("widthPt", asset.widthPt)
                put("heightPt", asset.heightPt)
                put("revision", asset.revision)
            }
            is TikzAsset.Missing -> put("status", "missing")
            is TikzAsset.Unsupported -> {
                put("status", "unsupported")
                put("reason", asset.reason)
            }
        }
    }

    fun iconStatus(status: TikzIconStatus): JsonObject = buildJsonObject {
        put("online", status.online)
        putJsonArray("packs") {
            for ((pack, installed) in status.packs) add(buildJsonObject {
                put("id", pack.id)
                put("name", pack.name)
                put("description", pack.description)
                put("icons", pack.icons)
                put("sizeMb", pack.sizeMb)
                put("installed", installed)
            })
        }
    }

    fun iconSearch(result: TikzIconSearch): JsonObject = buildJsonObject {
        putJsonArray("icons") {
            for (icon in result.icons) add(buildJsonObject {
                put("id", icon.id)
                put("set", icon.set)
                put("license", icon.license)
                put("offline", icon.offline)
                put("shape", buildJsonObject {
                    put("body", icon.shape.body)
                    put("width", icon.shape.width)
                    put("height", icon.shape.height)
                    put("left", icon.shape.left)
                    put("top", icon.shape.top)
                })
            })
        }
        result.problem?.let { put("problem", it) }
    }

    val nothing: JsonElement = JsonNull
}
