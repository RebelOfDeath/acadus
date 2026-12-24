package io.acadus.engine.rules

/** A piece of a text; [start] and [end] are offsets in it. */
data class TextSpan(val text: String, val start: Int, val end: Int)

/**
 * One rule comment. [rule] is the rule as written after `acadus:holds`, trimmed, and [start] and [end] are where
 * its text is. [commentStart] is where the `%` is. A [misplaced] comment stands behind text on its line, where it
 * cannot be above a sentence. [sentence] is the sentence below the comment.
 */
data class RuleComment(
    val rule: String,
    val start: Int,
    val end: Int,
    val commentStart: Int,
    val misplaced: Boolean,
    val sentence: TextSpan?
)

/**
 * Finds the rules of a LaTeX text and the sentence each one belongs to. Offsets refer to the text as given. A
 * carriage return counts as white space, so a CRLF text works too. TypeScript: `rules/sentences.ts`.
 */
object RuleSentences {
    private val RULE_COMMENT = Regex("""%+[ \t]*acadus:holds(?![A-Za-z0-9_])""")

    /** Commands that start a new block of text when they open a line. */
    private val BLOCK_COMMAND = Regex(
        """\\(?:item|begin|end|part|chapter|section|subsection|subsubsection|paragraph|subparagraph|caption|bibliography)(?![A-Za-z])"""
    )
    private val VERBATIM_ENV = Regex("""\\begin\{(verbatim|lstlisting|minted)\}.*?\\end\{\1\}""", RegexOption.DOT_MATCHES_ALL)
    private val INITIAL = Regex("[A-Z]")
    private val SPACES = Regex("[ \t\r\n]+")

    /** Words whose full stop does not end a sentence. */
    private val ABBREVIATIONS = ("e.g i.e cf vs al fig figs eq eqs eqn sec secs tab tabs ref refs ch chap app approx resp ca dr prof mr mrs " +
        "ms st vol pp alg thm no").split(' ').toSet()

    private fun isSpace(char: Char?) = char == ' ' || char == '\t' || char == '\r' || char == '\n'

    private fun lineEnd(text: String, at: Int): Int {
        val end = text.indexOf('\n', at)
        return if (end < 0) text.length else end
    }

    /** The first offset at or after [at] that is no space, tab or carriage return. Stays on the line. */
    private fun skipBlanks(text: String, at: Int): Int {
        var i = at
        while (i < text.length && text[i] != '\n' && isSpace(text[i])) i++
        return i
    }

    /** The offset of the first unescaped `%` in `[start, end)`, or -1. */
    private fun commentIn(text: String, start: Int, end: Int): Int {
        var i = start
        while (i < end) {
            if (text[i] == '\\') i++
            else if (text[i] == '%') return i
            i++
        }
        return -1
    }

    private fun endsWithAbbreviation(text: String, start: Int, stop: Int): Boolean {
        var from = stop
        while (from > start && text[from - 1].let { it in 'A'..'Z' || it in 'a'..'z' || it == '.' }) from--
        val word = text.substring(from, stop)
        if (word == "no") return false // "the answer is no." ends a sentence, "No. 5" does not
        if (INITIAL.matches(word)) return true
        return word.lowercase() in ABBREVIATIONS
    }

    /**
     * Where the sentence that starts at [start] ends: after its full stop, question or exclamation mark (and closing
     * brackets or quotes), or before a blank line, a block command such as `\item` or `\end`, another rule, or after
     * the `\\` that ends a table row.
     */
    private fun sentenceEnd(text: String, start: Int): Int {
        var last = start // the end of the last text seen, so trailing space and comments stay outside
        var i = start
        while (i < text.length) {
            val char = text[i]
            if (char == '\n') {
                val next = skipBlanks(text, i + 1)
                if (next >= text.length || text[next] == '\n') return last
                val rest = text.substring(next, minOf(next + 40, text.length))
                if (BLOCK_COMMAND.matchesAt(rest, 0) || RULE_COMMENT.matchesAt(rest, 0)) return last
                i = next
            } else if (isSpace(char)) i++
            else if (char == '%') i = lineEnd(text, i)
            else if (char == '\\') {
                val row = text.getOrNull(i + 1) == '\\'
                i = minOf(i + 2, text.length)
                last = i
                if (row) {
                    val after = skipBlanks(text, i)
                    if (after >= text.length || text[after] == '\n') return last
                }
            } else if (char == '.' || char == '!' || char == '?') {
                var after = i + 1
                while (after < text.length && text[after] in "})]'\"") after++
                val stops = (after >= text.length || isSpace(text[after])) && !(char == '.' && endsWithAbbreviation(text, start, i))
                last = after
                if (stops) {
                    var next = after
                    while (next < text.length && isSpace(text[next])) next++
                    val lowercaseFollows = next < text.length &&
                        Character.getType(text.codePointAt(next)) == Character.LOWERCASE_LETTER.toInt()
                    if (!lowercaseFollows) return last
                }
                i = after
            } else {
                i++
                last = i
            }
        }
        return last
    }

    /** The start of the text at or below [at], over comment lines, or null when a blank line or the end comes first. */
    private fun textStart(text: String, at: Int): Int? {
        var line = at
        while (line < text.length) {
            val first = skipBlanks(text, line)
            if (first >= text.length || text[first] == '\n') return null
            if (text[first] != '%') return first
            line = lineEnd(text, first) + 1
        }
        return null
    }

    /** The text with every verbatim, lstlisting and minted environment replaced by spaces of the same length. */
    private fun stripVerbatim(text: String) = VERBATIM_ENV.replace(text) { " ".repeat(it.value.length) }

    /** The sentences of [text] between [from] and [to], in order, without the comments between them. */
    fun sentencesIn(text: String, from: Int, to: Int): List<TextSpan> {
        val block = stripVerbatim(text).let { it.substring(0, minOf(to, it.length)) }
        val spans = mutableListOf<TextSpan>()
        var at = from
        while (at < to) {
            while (at < to && isSpace(block.getOrNull(at))) at++
            if (at >= to) break
            if (block[at] == '%') {
                at = lineEnd(block, at)
                continue
            }
            val end = maxOf(sentenceEnd(block, at), at + 1)
            spans += TextSpan(text.substring(at, end), at, end)
            at = end
        }
        return spans
    }

    /** Every rule in [text], in order. Rules in verbatim text do not count. */
    fun findRules(text: String): List<RuleComment> {
        if ("acadus:holds" !in text) return emptyList()
        val clean = stripVerbatim(text)
        val rules = mutableListOf<RuleComment>()
        var line = 0
        while (line < clean.length) {
            val end = lineEnd(clean, line)
            val comment = commentIn(clean, line, end)
            val match = if (comment < 0) null else RULE_COMMENT.matchAt(clean.substring(comment, end), 0)
            if (match != null) {
                var start = comment + match.value.length
                var stop = end
                while (start < stop && isSpace(clean[start])) start++
                while (stop > start && isSpace(clean[stop - 1])) stop--
                val misplaced = skipBlanks(clean, line) != comment
                val first = if (misplaced) null else textStart(clean, end + 1)
                val sentence = first?.let {
                    val last = sentenceEnd(clean, it)
                    TextSpan(text.substring(it, maxOf(it, last)), it, maxOf(it, last))
                }
                rules += RuleComment(clean.substring(start, stop), start, stop, comment, misplaced, sentence)
            }
            line = end + 1
        }
        return rules
    }

    /** A sentence without comments and with single spaces: line breaks and comments do not count as a change of it. */
    fun normalize(sentence: String): String = jsTrim(
        sentence.split('\n').joinToString(" ") { line ->
            val comment = commentIn(line, 0, line.length)
            if (comment < 0) line else line.substring(0, comment)
        }.replace(SPACES, " ")
    )

    /** The 1-based line of [offset] in [text]. */
    fun lineAt(text: String, offset: Int): Int {
        var line = 1
        var i = text.indexOf('\n')
        while (i >= 0 && i < offset) {
            line++
            i = text.indexOf('\n', i + 1)
        }
        return line
    }
}
