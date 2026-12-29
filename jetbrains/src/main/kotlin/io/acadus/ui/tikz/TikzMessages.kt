package io.acadus.ui.tikz

import io.acadus.engine.tikz.TikzAsset
import io.acadus.engine.tikz.TikzGraphicsService
import io.acadus.engine.tikz.TikzTex
import io.acadus.ui.page.IconMessages
import io.acadus.ui.page.PageMessages
import io.acadus.ui.page.PageRange
import io.acadus.ui.page.bool
import io.acadus.ui.page.int
import io.acadus.ui.page.range
import io.acadus.ui.page.ranges
import io.acadus.ui.page.string
import io.acadus.ui.page.strings
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * The messages of `webview-ui/src/tikz/protocol.ts`, read and written. Everything that comes from the page is
 * untrusted: [parse] returns only messages whose shape is the protocol's.
 */
object TikzMessages {

    /** Base64 of the largest image, with room for the rest of the message. */
    const val MAX_MESSAGE_CHARS = TikzGraphicsService.MAX_IMAGE_BYTES / 3 * 4 + 64 * 1024

    private const val MAX_NAMES = 200
    private val EXPORT_FORMATS = setOf("pdf", "svg", "png", "tex")

    data class Settings(val snap: Boolean, val grid: Boolean, val autoPreview: Boolean)

    sealed interface Request {
        data class ApplyChange(val baseVersion: Int, val range: PageRange, val text: String, val label: String) : Request
        data class LoadGraphics(val names: List<String>) : Request
        data class ImportImage(val name: String, val dataBase64: String) : Request
        data object PickImages : Request
        data class ImportUris(val uris: List<String>) : Request
        data object RenderPreview : Request
        data class AddLibraries(val libraries: List<String>) : Request
        data class ExportPicture(val format: String) : Request
        data class Icons(val request: IconMessages.Request) : Request

        /** A request with a method or parameters this host does not take. */
        data class Refused(val reason: String) : Request
    }

    sealed interface Message {
        data class Call(val id: Long, val request: Request) : Message
        data object Ready : Message
        data class Selection(val ranges: List<PageRange>) : Message
        data class OpenSource(val range: PageRange?) : Message
        data class Figure(val index: Int) : Message
        data object Undo : Message
        data object Redo : Message
        data class SetSettings(val settings: Settings) : Message
        data class Error(val message: String) : Message

        /** Not part of the protocol: this host's own script says whether a field that takes typing has the focus. */
        data class TextFocus(val field: Boolean) : Message
    }

    fun parse(text: String): Message? = when (val message = PageMessages.parse(text, MAX_MESSAGE_CHARS)) {
        null -> null
        is PageMessages.Envelope.Request -> Message.Call(message.id, request(message.method, message.params))
        is PageMessages.Envelope.Notification -> notification(message.name, message.payload)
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
                    Request.ApplyChange(base, range, PageMessages.lines(text), PageMessages.label(label, "Edit diagram"))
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
            in IconMessages.METHODS -> IconMessages.request(method, params)?.let { Request.Icons(it) } ?: bad
            else -> Request.Refused("This IDE does not offer $method.")
        }
    }

    private fun notification(name: String, payload: JsonObject?): Message? = when (name) {
        "ready" -> Message.Ready
        "textFocus" -> payload?.get("field").bool()?.let { Message.TextFocus(it) }
        "undo" -> Message.Undo
        "redo" -> Message.Redo
        "selection" -> payload?.get("ranges").ranges(MAX_NAMES)?.let { Message.Selection(it) }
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

    val nothing: JsonElement = JsonNull
}
