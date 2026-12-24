@file:OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)

package io.acadus.engine.comments

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject

/** An AI agent writes [agent] messages for the person named. */
data class CommentAuthor(val name: String, val agent: Boolean)

/** Where a thread belongs: [file] is relative to the project, and the text is stored with single spaces. */
data class CommentAnchor(
    val file: String,
    val quote: String,
    val before: String,
    val after: String,
    /** Which of the equal passages of the file, from 1, when the comment was made. */
    val occurrence: Int,
    /** How many equal passages the file had then. */
    val occurrences: Int
)

enum class CommentKind {
    COMMENT, REPLY, EDIT, DELETE, RESOLVE, REOPEN;

    val wireName = name.lowercase()
}

/** One event of a thread. [seen] names the latest events of the thread that the author had seen. */
data class CommentEvent(
    val id: String,
    val thread: String,
    val kind: CommentKind,
    val at: String,
    val author: CommentAuthor,
    val seen: List<String>,
    val text: String? = null,
    val target: String? = null,
    val anchor: CommentAnchor? = null
)

/** Either [event] or why the file does not count. */
class ParsedEvent(val event: CommentEvent?, val problem: String?)

/**
 * The files of comment threads. Every event is its own file that is written once and never changed, so two
 * branches that both reply merge in Git without a conflict: `.acadus/comments/<thread id>/<event id>.json`.
 * TypeScript: `comments/format.ts`.
 */
object CommentFormat {
    const val DIR = ".acadus/comments"
    const val SCHEMA = "acadus-comment/1"

    const val MAX_FILE_BYTES = 64 * 1024L
    const val MAX_THREADS = 5000
    const val MAX_EVENTS_PER_THREAD = 2000
    const val MAX_TEXT = 10_000
    const val MAX_QUOTE = 4000
    const val MAX_CONTEXT = 200
    const val MAX_NAME = 200
    const val MAX_SEEN = 2000

    /** Ids name folders and files, so they hold no dot and no separator. */
    private val ID = Regex("[A-Za-z0-9][A-Za-z0-9_-]{0,63}")
    private val TIME = Regex("""\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z""")
    private val INTEGER = Regex("""\d{1,10}""")

    fun isId(value: String): Boolean = ID.matches(value)

    /** A project-relative path with `/` that cannot leave the project. */
    fun isSafeRelativePath(value: String): Boolean {
        if (value.isEmpty() || value.length > 1000) return false
        if (value.startsWith("/") || '\\' in value || '\u0000' in value) return false
        if (value.length > 1 && value[1] == ':' && value[0].isLetter()) return false
        return value.split('/').none { it.isEmpty() || it == "." || it == ".." }
    }

    /** A new event id: the time, which keeps a folder listing in order, and 8 random hex digits. */
    fun eventId(at: String, random: String): String = "${at.filterNot { it in "-:." }}-$random"

    private fun string(element: JsonElement?): String? = (element as? JsonPrimitive)?.takeIf { it.isString }?.content

    private fun filled(element: JsonElement?, max: Int): String? =
        string(element)?.takeIf { it.length <= max && it.any { c -> !c.isWhitespace() } }

    private fun count(element: JsonElement?): Int? = (element as? JsonPrimitive)
        ?.takeIf { !it.isString && INTEGER.matches(it.content) }
        ?.content?.toLong()?.takeIf { it in 1..1_000_000_000 }?.toInt()

    private fun anchor(element: JsonElement?): CommentAnchor? {
        val value = element as? JsonObject ?: return null
        val file = string(value["file"])?.takeIf(::isSafeRelativePath) ?: return null
        val quote = filled(value["quote"], MAX_QUOTE) ?: return null
        val before = string(value["before"])?.takeIf { it.length <= MAX_CONTEXT } ?: return null
        val after = string(value["after"])?.takeIf { it.length <= MAX_CONTEXT } ?: return null
        val occurrence = count(value["occurrence"]) ?: return null
        val occurrences = count(value["occurrences"]) ?: return null
        if (occurrence > occurrences) return null
        return CommentAnchor(file, quote, before, after, occurrence, occurrences)
    }

    private fun problem(text: String) = ParsedEvent(null, text)
    private fun invalid(what: String) = problem("has no valid $what")

    /** Read the text of the file `<thread>/<id>.json`. */
    fun parse(text: String, thread: String, id: String): ParsedEvent {
        val json = runCatching { Json.parseToJsonElement(text) }.getOrNull() ?: return problem("cannot be read as JSON")
        val value = json as? JsonObject
        val format = string(value?.get("format"))
        if (value == null || format == null) return problem("is not a comment file")
        if (format != SCHEMA) {
            return problem(
                if (format.startsWith("acadus-comment/")) "has the format ${format.take(40)}, which this version of Acadus does not know"
                else "is not a comment file"
            )
        }
        val kindName = string(value["kind"])
        val kind = CommentKind.entries.firstOrNull { it.wireName == kindName } ?: return problem("has an unknown kind")
        if (string(value["id"]) != id) return invalid("id (it differs from the file name)")
        if (string(value["thread"]) != thread) return invalid("thread (it differs from the folder name)")
        val at = string(value["at"])?.takeIf(TIME::matches) ?: return invalid("time")
        val author = value["author"] as? JsonObject
        val name = filled(author?.get("name"), MAX_NAME)
        val agent = (author?.get("agent") as? JsonPrimitive)?.takeIf { !it.isString && (it.content == "true" || it.content == "false") }
        if (name == null || agent == null) return invalid("author")
        val rawSeen = value["seen"] as? JsonArray
        val seen = rawSeen?.mapNotNull { string(it)?.takeIf(::isId) }
        if (rawSeen == null || rawSeen.size > MAX_SEEN || seen?.size != rawSeen.size) return invalid("list of seen events")
        val base = CommentEvent(id, thread, kind, at, CommentAuthor(name, agent.content == "true"), seen)
        if (kind == CommentKind.RESOLVE || kind == CommentKind.REOPEN) return ParsedEvent(base, null)
        var target: String? = null
        if (kind == CommentKind.EDIT || kind == CommentKind.DELETE) {
            target = string(value["target"])?.takeIf(::isId) ?: return invalid("target")
            if (kind == CommentKind.DELETE) return ParsedEvent(base.copy(target = target), null)
        }
        val body = filled(value["text"], MAX_TEXT) ?: return invalid("text")
        if (kind != CommentKind.COMMENT) return ParsedEvent(base.copy(text = body, target = target), null)
        val anchor = anchor(value["anchor"]) ?: return invalid("anchor")
        return ParsedEvent(base.copy(text = body, anchor = anchor), null)
    }

    private val pretty = Json { prettyPrint = true; prettyPrintIndent = "  " }

    /** The content of an event's file, as the TypeScript core writes it. */
    fun format(event: CommentEvent): String {
        val json = buildJsonObject {
            put("format", SCHEMA)
            put("id", event.id)
            put("thread", event.thread)
            put("kind", event.kind.wireName)
            put("at", event.at)
            putJsonObject("author") {
                put("name", event.author.name)
                put("agent", event.author.agent)
            }
            putJsonArray("seen") { event.seen.forEach { add(it) } }
            event.target?.let { put("target", it) }
            event.text?.let { put("text", it) }
            event.anchor?.let { anchor ->
                putJsonObject("anchor") {
                    put("file", anchor.file)
                    put("quote", anchor.quote)
                    put("before", anchor.before)
                    put("after", anchor.after)
                    put("occurrence", anchor.occurrence)
                    put("occurrences", anchor.occurrences)
                }
            }
        }
        return pretty.encodeToString(JsonObject.serializer(), json) + "\n"
    }
}
