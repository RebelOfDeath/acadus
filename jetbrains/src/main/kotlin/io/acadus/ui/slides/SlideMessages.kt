package io.acadus.ui.slides

import io.acadus.engine.slides.CompiledSlides
import io.acadus.engine.slides.MarkedSource
import io.acadus.engine.slides.SlideScope
import io.acadus.engine.slides.SlideTemplate
import io.acadus.engine.slides.SlideValue
import io.acadus.ui.page.IconMessages
import io.acadus.ui.page.PageMessages
import io.acadus.ui.page.PageRange
import io.acadus.ui.page.bool
import io.acadus.ui.page.int
import io.acadus.ui.page.obj
import io.acadus.ui.page.range
import io.acadus.ui.page.ranges
import io.acadus.ui.page.string
import io.acadus.ui.page.strings
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import java.util.Base64

/**
 * The messages of `webview-ui/src/slides/protocol.ts`, read and written. Everything that comes from the page is
 * untrusted: [parse] returns only messages whose shape is the protocol's.
 */
object SlideMessages {

    /** The largest file that the page may have written: an exported deck or a presentation. */
    const val MAX_FILE_BYTES = 200 * 1024 * 1024
    private const val MAX_MESSAGE_CHARS = MAX_FILE_BYTES / 3 * 4 + 64 * 1024

    private const val MAX_NAMES = 200
    private const val MAX_CHANGES = 5000
    private const val MAX_NAME = 200
    private val EXTENSIONS = setOf("pptx", "pdf")

    data class Settings(val snap: Boolean, val grid: Boolean, val notes: Boolean)

    data class Change(val range: PageRange, val text: String)

    sealed interface Request {
        data class ApplyChanges(val baseVersion: Int, val changes: List<Change>, val label: String) : Request
        data class Compile(val source: MarkedSource, val scope: SlideScope, val lane: String = "") : Request
        data class ImportImage(val name: String, val dataBase64: String) : Request
        data object PickImages : Request
        data class ImportUris(val uris: List<String>) : Request
        data class ReadImage(val name: String) : Request
        data object ListTemplates : Request
        data class ApplyTemplate(val id: String) : Request
        data object SaveTemplate : Request
        data object AddTemplate : Request
        class SaveFile(val suggestedName: String, val extension: String, val dataBase64: String) : Request
        class Present(val html: String) : Request
        data class Icons(val request: IconMessages.Request) : Request

        /** A request with a method or parameters this host does not take. */
        data class Refused(val reason: String) : Request
    }

    sealed interface Message {
        data class Call(val id: Long, val request: Request) : Message
        data object Ready : Message
        data class Selection(val slide: Int, val ranges: List<PageRange>) : Message
        data class OpenSource(val range: PageRange) : Message
        data class EditDiagram(val figureIndex: Int) : Message
        data object Undo : Message
        data object Redo : Message
        data class SetSettings(val settings: Settings) : Message
        data class Exported(val summary: String) : Message
        data class Error(val message: String) : Message

        /** Not part of the protocol: this host's own script says whether a field that takes typing has the focus. */
        data class TextFocus(val field: Boolean) : Message
    }

    fun parse(text: String): Message? = when (val message = PageMessages.parse(text, MAX_MESSAGE_CHARS)) {
        null -> null
        is PageMessages.Envelope.Request -> Message.Call(message.id, request(message.method, message.params))
        is PageMessages.Envelope.Notification -> notification(message.name, message.payload)
    }

    private fun request(method: String, params: JsonObject): Request = when (method) {
        "applyChanges" -> applyChanges(params)
        "compile" -> compile(params)
        "importImage" -> {
            val name = params["name"].string()
            val data = params["dataBase64"].string()
            if (name == null || data == null) Request.Refused("The editor sent no image.") else Request.ImportImage(name, data)
        }
        "pickImages" -> Request.PickImages
        "importUris" -> params["uris"].strings(MAX_NAMES)?.let { Request.ImportUris(it) }
            ?: Request.Refused("The editor sent no files.")
        "readImage" -> params["name"].string()?.let { Request.ReadImage(it) }
        "listTemplates" -> Request.ListTemplates
        "applyTemplate" -> params["id"].string()?.let { Request.ApplyTemplate(it) }
        "saveTemplate" -> Request.SaveTemplate
        "addTemplate" -> Request.AddTemplate
        "saveFile" -> {
            val name = params["suggestedName"].string()
            val extension = params["extension"].string()?.takeIf { it in EXTENSIONS }
            val data = params["dataBase64"].string()
            if (name == null || extension == null || data == null) null else Request.SaveFile(fileName(name, extension), extension, data)
        }
        "present" -> params["html"].string()?.let { Request.Present(it) }
        in IconMessages.METHODS -> IconMessages.request(method, params)?.let { Request.Icons(it) }
        else -> Request.Refused("This IDE does not offer $method.")
    } ?: Request.Refused("The editor sent a $method request that cannot be carried out.")

    private fun applyChanges(params: JsonObject): Request? {
        val base = params["baseVersion"].int() ?: return null
        val label = params["label"].string() ?: return null
        val changes = (params["changes"] as? JsonArray)?.takeIf { it.size <= MAX_CHANGES } ?: return null
        return Request.ApplyChanges(
            base,
            changes.map { change ->
                Change(change.obj()?.get("range").range() ?: return null, PageMessages.lines(change.obj()?.get("text").string() ?: return null))
            },
            PageMessages.label(label, "Edit slide"),
        )
    }

    private fun compile(params: JsonObject): Request? {
        val source = params["source"].obj() ?: return null
        return Request.Compile(
            MarkedSource(source["preamble"].string() ?: return null, source["body"].string() ?: return null),
            SlideScope.of(params["scope"].string()) ?: return null,
            params["lane"].string().orEmpty().take(MAX_NAME),
        )
    }

    /** A plain file name with [extension], from a name of the page. */
    private fun fileName(name: String, extension: String): String {
        val plain = name.substringAfterLast('/').substringAfterLast('\\').filter { it >= ' ' && it !in ":*?\"<>|" }.trim().trimStart('.')
        val stem = if (plain.endsWith(".$extension", ignoreCase = true)) plain.dropLast(extension.length + 1) else plain
        return "${stem.take(MAX_NAME).trim().ifEmpty { "slides" }}.$extension"
    }

    private fun notification(name: String, payload: JsonObject?): Message? = when (name) {
        "ready" -> Message.Ready
        "textFocus" -> payload?.get("field").bool()?.let { Message.TextFocus(it) }
        "undo" -> Message.Undo
        "redo" -> Message.Redo
        "selection" -> {
            val slide = payload?.get("slide").int()?.takeIf { it >= 0 }
            val ranges = payload?.get("ranges").ranges(MAX_NAMES)
            if (slide == null || ranges == null) null else Message.Selection(slide, ranges)
        }
        "openSource" -> payload?.get("range").range()?.let { Message.OpenSource(it) }
        "editDiagram" -> payload?.get("figureIndex").int()?.takeIf { it >= 0 }?.let { Message.EditDiagram(it) }
        "setSettings" -> {
            val snap = payload?.get("snap").bool()
            val grid = payload?.get("grid").bool()
            val notes = payload?.get("notes").bool()
            if (snap == null || grid == null || notes == null) null else Message.SetSettings(Settings(snap, grid, notes))
        }
        "exported" -> payload?.get("report").obj()?.let { report(it) }
        "error" -> payload?.get("message").string()?.let { Message.Error(it.take(2000)) }
        else -> null
    }

    /** One line about an export, for the log: the page shows the report itself. */
    private fun report(report: JsonObject) = Message.Exported(
        "${report["slides"].int() ?: 0} slides exported to PowerPoint, ${(report["pictures"] as? JsonArray).orEmpty().size} parts as " +
            "pictures, ${(report["warnings"] as? JsonArray).orEmpty().size} warnings.",
    )

    fun settings(settings: Settings): JsonObject = buildJsonObject {
        put("snap", settings.snap)
        put("grid", settings.grid)
        put("notes", settings.notes)
    }

    fun values(values: List<SlideValue>): JsonArray = buildJsonArray {
        for (value in values) add(buildJsonObject {
            put("id", value.id)
            put("value", value.value)
            put("stale", value.stale)
            value.description?.let { put("description", it) }
        })
    }

    fun template(template: SlideTemplate): JsonObject = buildJsonObject {
        put("id", template.id)
        put("name", template.name)
        put("description", template.description)
        put("origin", template.origin.id)
        template.preview?.let { put("preview", it) }
        putJsonArray("missing") { template.missingPackages.forEach { add(it) } }
    }

    fun JsonObjectBuilder.compiled(slides: CompiledSlides) {
        put("pdfBase64", Base64.getEncoder().encodeToString(slides.pdf))
        put("marks", slides.marks)
        putJsonArray("overfull") {
            for (box in slides.overfull) add(buildJsonObject {
                put("line", box.line)
                put("cm", box.cm)
            })
        }
    }
}
