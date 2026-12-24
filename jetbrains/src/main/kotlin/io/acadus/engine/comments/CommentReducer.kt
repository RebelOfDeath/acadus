package io.acadus.engine.comments

data class MessageVersion(val id: String, val at: String, val author: CommentAuthor, val text: String)

data class CommentMessage(
    /** The id of the event that started the message. */
    val id: String,
    val at: String,
    val author: CommentAuthor,
    /** The current text, empty when the message was deleted. */
    val text: String,
    val deleted: Boolean,
    val edited: Boolean,
    /** Two people edited the message without seeing each other's text. [history] holds both. */
    val conflict: Boolean,
    /** The text as first written and after every edit, oldest first. */
    val history: List<MessageVersion>
)

data class CommentThread(
    val id: String,
    val anchor: CommentAnchor,
    val resolved: Boolean,
    /** Who resolved it, while it is resolved. */
    val resolvedBy: CommentAuthor?,
    /** The first comment and the replies, oldest first. */
    val messages: List<CommentMessage>,
    /** Every message was deleted. */
    val deleted: Boolean,
    val createdAt: String,
    val updatedAt: String
) {
    val status: String get() = if (resolved) "resolved" else "open"
}

/**
 * The state of a thread, a pure function of its events: the order in which the files are read does not
 * matter. TypeScript: `comments/reducer.ts`.
 */
object CommentReducer {

    private val order = compareBy<CommentEvent> { it.at }.thenBy { it.id }

    /** The events that no other event names as seen: what the next event's author has seen. */
    fun heads(events: List<CommentEvent>): List<String> {
        val seen = events.flatMapTo(HashSet()) { it.seen }
        return events.map { it.id }.filter { it !in seen }.sorted()
    }

    /**
     * The thread of the events of one folder, or null while its first comment is missing (a merge that is not
     * complete, or a file that cannot be read).
     */
    fun reduce(id: String, events: List<CommentEvent>): CommentThread? {
        val sorted = events.associateBy { it.id }.values.sortedWith(order)
        val root = sorted.firstOrNull { it.id == id && it.kind == CommentKind.COMMENT } ?: return null
        val anchor = root.anchor ?: return null

        // The events that the author of an event had seen, directly or through the events those had seen.
        val byId = sorted.associateBy { it.id }
        val pasts = HashMap<String, Set<String>>()
        fun past(of: String): Set<String> = pasts.getOrPut(of) {
            val found = HashSet<String>()
            val open = ArrayDeque(byId[of]?.seen.orEmpty())
            while (open.isNotEmpty()) {
                val next = open.removeLast()
                if (found.add(next)) open.addAll(byId[next]?.seen.orEmpty())
            }
            found
        }

        // Of events that change the same thing: those that no other of them had seen, oldest first.
        fun latest(changes: List<CommentEvent>) =
            changes.filter { event -> changes.none { it.id != event.id && event.id in past(it.id) } }

        val written = listOf(root) + sorted.filter { it.kind == CommentKind.REPLY }
        val messages = written.map { start ->
            val changes = sorted.filter { it.target == start.id }
            val edits = changes.filter { it.kind == CommentKind.EDIT }
            val deleted = changes.any { it.kind == CommentKind.DELETE }
            val newest = latest(edits)
            val current = newest.lastOrNull() ?: start
            CommentMessage(
                id = start.id,
                at = start.at,
                author = start.author,
                text = if (deleted) "" else current.text.orEmpty(),
                deleted = deleted,
                edited = !deleted && edits.isNotEmpty(),
                conflict = !deleted && newest.map { it.text }.toSet().size > 1,
                history = (listOf(start) + edits).map { MessageVersion(it.id, it.at, it.author, it.text.orEmpty()) }
            )
        }

        val state = latest(sorted.filter { it.kind == CommentKind.RESOLVE || it.kind == CommentKind.REOPEN }).lastOrNull()
        // A reply written without having seen the resolve, and not seen by the one who resolved, reopens.
        val deletedIds = messages.filter { it.deleted }.mapTo(HashSet()) { it.id }
        val resolved = state?.kind == CommentKind.RESOLVE && written.none { reply ->
            reply.id != root.id && reply.id !in deletedIds && reply.id !in past(state.id) && state.id !in past(reply.id)
        }
        return CommentThread(
            id = id,
            anchor = anchor,
            resolved = resolved,
            resolvedBy = if (resolved) state?.author else null,
            messages = messages,
            deleted = messages.all { it.deleted },
            createdAt = root.at,
            updatedAt = sorted.last().at
        )
    }
}
