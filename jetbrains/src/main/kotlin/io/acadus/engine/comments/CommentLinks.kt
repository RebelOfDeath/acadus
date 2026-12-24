package io.acadus.engine.comments

/** A link in the text of a comment: [kind] is run, value, figure, paper, commit, file or web. */
data class CommentLink(val start: Int, val end: Int, val kind: String, val target: String, val line: Int?)

/**
 * The links in the text of a comment: `@run:<id>`, `@value:<id>`, `@figure:<id>`, `@paper:<id>`,
 * `@commit:<hash>`, `@file:<path>` (with `:<line>`, and in quotes when the path has spaces) and web addresses.
 * TypeScript: `comments/links.ts`.
 */
object CommentLinks {
    private val LINK = Regex(
        """(?<![A-Za-z0-9_@./-])@(run|value|figure|paper|commit|file):("[^"\r\n]*"(?::[0-9]+)?|[^ \t\r\n"<>]+)|(?<![A-Za-z0-9])https?://[^ \t\r\n<>"]+"""
    )
    private val NAME = Regex("[A-Za-z0-9][A-Za-z0-9_.:+-]*")
    private val COMMIT = Regex("[0-9a-fA-F]{7,64}")
    private val QUOTED = Regex("\"(.*)\"(?::([0-9]+))?")
    private val PLAIN = Regex("(.*?)(?::([0-9]+))?")
    private val WEB = Regex("https?://[^/].*")
    private val OPEN = mapOf(')' to '(', ']' to '[', '}' to '{')

    /** [word] without the punctuation that ends a sentence or closes a bracket around it. */
    private fun trimEnd(word: String): String {
        var end = word.length
        while (end > 0) {
            val char = word[end - 1]
            val opening = OPEN[char]
            if (char in ".,;:!?'") end--
            else if (opening != null) {
                val part = word.substring(0, end)
                if (part.count { it == opening } >= part.count { it == char }) break
                end--
            } else break
        }
        return word.substring(0, end)
    }

    fun find(text: String): List<CommentLink> = LINK.findAll(text).mapNotNull { match ->
        val kind = match.groups[1]?.value ?: "web"
        val raw = match.groups[2]?.value ?: match.value
        val quoted = raw.startsWith("\"")
        val trimmed = if (quoted) raw else trimEnd(raw)
        val start = match.range.first
        val end = start + match.value.length - (raw.length - trimmed.length)
        var target = trimmed
        var line: Int? = null
        when (kind) {
            "file" -> {
                val parts = (if (quoted) QUOTED else PLAIN).matchEntire(trimmed)
                target = parts?.groups?.get(1)?.value.orEmpty()
                line = parts?.groups?.get(2)?.value?.let { minOf(it.toBigInteger(), 1_000_000_000.toBigInteger()).toInt() }
                if (!CommentFormat.isSafeRelativePath(target)) return@mapNotNull null
            }
            "web" -> if (!WEB.matches(target)) return@mapNotNull null
            else -> if (!(if (kind == "commit") COMMIT else NAME).matches(target)) return@mapNotNull null
        }
        CommentLink(start, end, kind, target, line)
    }.toList()
}
