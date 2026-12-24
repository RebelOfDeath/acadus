package io.acadus.ui.comments

import com.intellij.openapi.util.text.StringUtil
import io.acadus.engine.comments.CommentAuthor
import io.acadus.engine.comments.CommentLink
import io.acadus.engine.comments.CommentLinks
import io.acadus.engine.comments.LocatedThread
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/**
 * A thread as the HTML of its window. The text comes from co-authors and agents, so all of it is escaped: the
 * only anchors are the ones written here, and their targets are numbers that the window looks up again.
 */
internal object CommentHtml {
    private val TIME = DateTimeFormatter.ofPattern("d MMM yyyy, HH:mm")

    fun author(author: CommentAuthor): String = if (author.agent) "${author.name} (agent)" else author.name

    /** [me] is the name under which the person here writes; only their own messages can be changed. */
    fun thread(located: LocatedThread, me: String): String = buildString {
        val thread = located.thread
        append("<html><body>")
        val current = located.place?.current
        val place = located.place?.let { "${thread.anchor.file}, line ${it.line}" + if (current != null) ", text changed" else "" }
            ?: "${thread.anchor.file}, text removed"
        append("<p><b>").append(escape(place)).append("</b></p>")
        append("<blockquote><i>").append(escape(thread.anchor.quote)).append("</i></blockquote>")
        if (current != null) append("<p>Text changed. It now reads:</p><blockquote>").append(escape(current)).append("</blockquote>")
        thread.messages.forEachIndexed { index, message ->
            append("<p><b>").append(escape(author(message.author))).append("</b> <font color='#808080'>")
            append(escape(time(message.at)))
            if (message.conflict) append(", edited on two branches") else if (message.edited && !message.deleted) append(", edited")
            append("</font><br>")
            if (message.deleted) append("<i>Message deleted.</i>") else append(text(message.text, index))
            if (!message.deleted && !message.author.agent && message.author.name == me) {
                append("<br><a href='edit:").append(index).append("'>Edit</a> &nbsp; <a href='delete:")
                    .append(index).append("'>Delete</a>")
            }
            append("</p>")
        }
        thread.resolvedBy?.let { append("<p><i>Resolved by ").append(escape(author(it))).append(".</i></p>") }
        append("</body></html>")
    }

    private fun text(text: String, message: Int): String = buildString {
        var at = 0
        CommentLinks.find(text).forEachIndexed { index, link ->
            append(escape(text.substring(at, link.start)))
            append("<a href='link:").append(message).append(':').append(index).append("'>")
            append(escape(text.substring(link.start, link.end))).append("</a>")
            at = link.end
        }
        append(escape(text.substring(at)))
    }

    /** The link that `link:<message>:<index>` stands for. */
    fun link(located: LocatedThread, href: String): CommentLink? {
        val parts = href.split(':')
        if (parts.size != 3 || parts[0] != "link") return null
        val message = parts[1].toIntOrNull()?.let { located.thread.messages.getOrNull(it) } ?: return null
        return parts[2].toIntOrNull()?.let { CommentLinks.find(message.text).getOrNull(it) }
    }

    private fun escape(value: String): String = StringUtil.escapeXmlEntities(value).replace("\n", "<br>")

    private fun time(at: String): String =
        runCatching { TIME.format(Instant.parse(at).atZone(ZoneId.systemDefault())) }.getOrDefault(at)
}
