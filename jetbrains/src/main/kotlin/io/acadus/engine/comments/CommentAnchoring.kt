package io.acadus.engine.comments

/**
 * Offsets into the text as given. [changed]: the commented text is not there any more, and the place is what
 * now stands between its surroundings.
 */
data class TextPlace(val start: Int, val end: Int, val changed: Boolean = false)

/** [place], or why there is none: `gone`, or `ambiguous` when several passages could be the text. */
data class Located(val place: TextPlace?, val lost: String? = null)

/**
 * Finds the text a comment belongs to. Text is compared with every run of white space as one space, so a line
 * wrapped anew or a CRLF file does not count as a change. A comment whose text was edited stays between the
 * words that surrounded it, marked as changed. A comment whose text was removed, or could be at one of several
 * places, has no place: it is never put somewhere by guess. TypeScript: `comments/anchor.ts`.
 */
object CommentAnchoring {
    /** Characters kept on each side of the commented text. */
    private const val CONTEXT = 48

    /** A passage that is not the only candidate needs this much of its surroundings to agree. */
    private const val ENOUGH = 12

    /** And this much more than the next best. */
    private const val MARGIN = 6

    /** An edited passage is found again between its surroundings: a side needs this many characters. */
    private const val SIDE = 16

    /** How much of one side, next to the passage, the edit may have changed too. */
    private const val TOUCHED = 24

    /** The new text is at most twice as long as the old one, and this much more. */
    private const val GROWTH = 40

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

    /**
     * A stretch of the normalized text that the passage could have become; empty when it was removed. [low] and
     * [high] hold the white space around it, [trim] counts the characters of a side that do not stand any more,
     * and [whole] says that both sides stand as they were kept.
     */
    private class Gap(val from: Int, val to: Int, val low: Int, val high: Int, val trim: Int, val whole: Boolean)

    /** Where one reading of a side stands: where it ends (before the passage) or starts (after it). */
    private class Side(val at: List<Int>, val trim: Int)

    private fun bare(text: String): String = text.trim { it == ' ' }

    private fun lead(text: String): Int = text.length - text.trimStart { it == ' ' }.length

    /**
     * Where one side of the passage still stands. A side that is short because the file ended there counts only
     * at that end of the file. A longer side stands as a whole, or, when the edit reached into it, with [SIDE]
     * characters that end at a word at most [TOUCHED] characters away from the passage.
     */
    private fun sides(text: String, kept: String, before: Boolean): List<Side> {
        val side = bare(kept)
        if (side.length < SIDE) {
            // Short, and not because the file ended: too little to go by.
            if (kept.length >= CONTEXT - 1) return emptyList()
            val first = lead(text)
            val last = text.trimEnd { it == ' ' }.length
            val there = if (before) text.startsWith(side, first) else text.substring(0, last).endsWith(side)
            return if (there) listOf(Side(listOf(if (before) first + side.length else last - side.length), 0)) else emptyList()
        }
        val found = mutableListOf<Side>()
        fun add(key: String, trim: Int) {
            val at = matches(text, key).map { if (before) it + key.length else it }
            if (at.isNotEmpty()) found.add(Side(at, trim))
        }
        add(side, 0)
        var trim = 1
        while (trim <= TOUCHED && side.length - trim >= SIDE) {
            val cut = if (before) side.length - trim else trim
            if (side[if (before) cut else cut - 1] == ' ') {
                add(bare(if (before) side.substring(cut - SIDE, cut) else side.substring(cut, cut + SIDE)), trim)
            }
            trim++
        }
        return found
    }

    /**
     * The stretches between the two surroundings of the passage. One side that says something must stand as a
     * whole, so that a sentence built like its neighbour is not taken for it.
     */
    private fun gaps(text: String, anchor: CommentAnchor): List<Gap> {
        fun tells(kept: String) = bare(kept).length >= SIDE
        val found = mutableListOf<Gap>()
        val after = sides(text, anchor.after, false)
        for (left in sides(text, anchor.before, true)) {
            for (right in after) {
                if (!(left.trim == 0 && tells(anchor.before)) && !(right.trim == 0 && tells(anchor.after))) continue
                if (left.trim > 0 && right.trim > 0) continue
                val trim = left.trim + right.trim
                val limit = 2 * anchor.quote.length + GROWTH + trim
                for (end in left.at) {
                    val start = right.at.firstOrNull { it >= end } ?: continue
                    // Only the nearest pair: another `before` that stands closer is the one that counts.
                    if (left.at.any { it > end && it <= start }) continue
                    val between = text.substring(end, start)
                    if (bare(between).length > limit) continue
                    val from = end + lead(between)
                    found.add(Gap(from, from + bare(between).length, end, start, trim, trim == 0))
                }
            }
        }
        return found
    }

    /**
     * The one stretch between the surroundings, or null when there is none; `ambiguous` is true when there are
     * several. Stretches that overlap are one place, read with as much of its surroundings as stands.
     */
    private fun between(text: String, anchor: CommentAnchor): Pair<Gap?, Boolean> {
        val all = gaps(text, anchor).sortedWith(compareBy<Gap> { it.trim }.thenBy { it.from })
        val best = all.firstOrNull() ?: return null to false
        return if (all.any { it.low > best.high || it.high < best.low }) null to true else best to false
    }

    /** Where the anchor's text is in [source] now. */
    fun locate(anchor: CommentAnchor, source: String): Located {
        val normalized = normalize(source)
        val text = normalized.text
        val found = matches(text, anchor.quote)
        fun range(from: Int, to: Int, changed: Boolean = false) =
            Located(TextPlace(normalized.offsets[from], normalized.offsets[to - 1] + 1, changed))
        fun place(at: Int) = range(at, at + anchor.quote.length)

        // When the passages that read as the text do not say where the comment is.
        fun edited(lost: String): Located {
            val (gap, ambiguous) = between(text, anchor)
            return when {
                ambiguous -> Located(null, "ambiguous")
                gap == null -> Located(null, lost)
                gap.to > gap.from -> range(gap.from, gap.to, true)
                else -> Located(null, "gone")
            }
        }
        if (found.isEmpty()) return edited("gone")

        // A passage whose surroundings agree only in part is a twin of the commented one when another spot,
        // between both whole sides, holds other text.
        fun partial(at: Int): Located {
            val gap = between(text, anchor).first
            val elsewhere = gap != null && gap.whole && gap.to > gap.from &&
                (at >= gap.to || at + anchor.quote.length <= gap.from)
            return if (elsewhere) range(gap!!.from, gap.to, true) else place(at)
        }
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
            return if (best.score >= ENOUGH && best.score - next.score >= MARGIN) partial(best.at) else edited("ambiguous")
        }
        // The only passage left. One that had twins could be another of them, so its surroundings must agree.
        val sure = if (anchor.occurrences == 1) best.score >= 8 || anchor.quote.length >= ENOUGH else best.score >= ENOUGH
        return if (sure) partial(best.at) else edited("gone")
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
