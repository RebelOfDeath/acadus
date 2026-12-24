package io.acadus.engine.comments

/** Offsets into the text as given. */
data class TextPlace(val start: Int, val end: Int)

/** [place], or why there is none: `gone`, or `ambiguous` when several passages could be the text. */
data class Located(val place: TextPlace?, val lost: String? = null)

/**
 * Finds the text a comment belongs to. Text is compared with every run of white space as one space, so a line
 * wrapped anew or a CRLF file does not count as a change. A comment whose text is gone, or could be one of
 * several passages, has no place: it is never put somewhere by guess. TypeScript: `comments/anchor.ts`.
 */
object CommentAnchoring {
    /** Characters kept on each side of the commented text. */
    private const val CONTEXT = 48

    /** A passage that is not the only candidate needs this much of its surroundings to agree. */
    private const val ENOUGH = 12

    /** And this much more than the next best. */
    private const val MARGIN = 6

    /** The text with single spaces; [offsets] holds the offset in the original of each of its characters. */
    private class Normalized(val text: String, val offsets: IntArray)

    private fun normalize(source: String): Normalized {
        val text = StringBuilder()
        val offsets = IntArray(source.length)
        for ((i, char) in source.withIndex()) {
            val space = char == ' ' || char == '\n' || char == '\r' || char == '\t' || char == '\u000C'
            if (space && text.endsWith(' ')) continue
            offsets[text.length] = i
            text.append(if (space) ' ' else char)
        }
        return Normalized(text.toString(), offsets.copyOf(text.length))
    }

    private fun matches(text: String, quote: String): List<Int> =
        generateSequence(text.indexOf(quote).takeIf { it >= 0 }) { at -> text.indexOf(quote, at + 1).takeIf { it >= 0 } }.toList()

    /** [text] without a half of a surrogate pair at either end. */
    private fun whole(text: String): String {
        val from = if (text.firstOrNull()?.isLowSurrogate() == true) 1 else 0
        val to = if (text.lastOrNull()?.isHighSurrogate() == true) text.length - 1 else text.length
        return if (from < to) text.substring(from, to) else ""
    }

    /** The anchor of the selection `[start, end)` of [source], or null when it holds no text or too much. */
    fun makeAnchor(file: String, source: String, start: Int, end: Int): CommentAnchor? {
        val normalized = normalize(source)
        val text = normalized.text
        var from = normalized.offsets.indexOfFirst { it >= start }
        if (from < 0) return null
        var to = from
        while (to < text.length && normalized.offsets[to] < end) to++
        while (from < to && text[from] == ' ') from++
        while (to > from && text[to - 1] == ' ') to--
        val quote = whole(text.substring(from, to))
        if (quote.isEmpty() || quote.length > CommentFormat.MAX_QUOTE) return null
        from = text.indexOf(quote, from)
        val all = matches(text, quote)
        val behind = from + quote.length
        return CommentAnchor(
            file = file,
            quote = quote,
            before = whole(text.substring(maxOf(0, from - CONTEXT), from)),
            after = whole(text.substring(behind, minOf(text.length, behind + CONTEXT))),
            occurrence = all.indexOf(from) + 1,
            occurrences = all.size
        )
    }

    private class Match(val at: Int, val score: Int, val full: Boolean)

    /** How many characters of the surroundings of the passage at [at] agree with the anchor's. */
    private fun agreement(text: String, at: Int, anchor: CommentAnchor): Match {
        val before = anchor.before
        val after = anchor.after
        var left = 0
        while (left < before.length && left < at && text[at - 1 - left] == before[before.length - 1 - left]) left++
        var right = 0
        val behind = at + anchor.quote.length
        while (right < after.length && text.getOrNull(behind + right) == after[right]) right++
        return Match(at, left + right, left == before.length && right == after.length)
    }

    /** Where the anchor's text is in [source] now. */
    fun locate(anchor: CommentAnchor, source: String): Located {
        val normalized = normalize(source)
        val found = matches(normalized.text, anchor.quote)
        if (found.isEmpty()) return Located(null, "gone")
        fun place(at: Int) = Located(TextPlace(normalized.offsets[at], normalized.offsets[at + anchor.quote.length - 1] + 1))
        val scored = found.map { agreement(normalized.text, it, anchor) }
        val full = scored.filter { it.full }
        if (full.size == 1) return place(full.single().at)
        if (full.size > 1) {
            // Equal passages with equal surroundings: only the count tells them apart.
            val match = if (found.size == anchor.occurrences) found.getOrNull(anchor.occurrence - 1) else null
            return match?.let(::place) ?: Located(null, "ambiguous")
        }
        val ranked = scored.sortedByDescending { it.score }
        val best = ranked.first()
        val next = ranked.getOrNull(1)
        if (next != null) {
            return if (best.score >= ENOUGH && best.score - next.score >= MARGIN) place(best.at) else Located(null, "ambiguous")
        }
        // The only passage left. One that had twins could be another of them, so its surroundings must agree.
        val sure = if (anchor.occurrences == 1) best.score >= 8 || anchor.quote.length >= ENOUGH else best.score >= ENOUGH
        return if (sure) place(best.at) else Located(null, "gone")
    }

    /** Every passage of [source] that reads as [quote] does, white space aside. */
    fun passages(source: String, quote: String): List<TextPlace> {
        val normalized = normalize(source)
        val wanted = normalize(quote).text.trim(' ')
        if (wanted.isEmpty()) return emptyList()
        return matches(normalized.text, wanted).map {
            TextPlace(normalized.offsets[it], normalized.offsets[it + wanted.length - 1] + 1)
        }
    }
}
