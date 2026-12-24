package io.acadus.engine.rules

/** A sentence that a broken rule stands above. [rules] are every readable rule of the sentence, in order. */
data class SentenceToReword(
    /** From the first rule of the sentence to the end of the sentence. A rewrite replaces all of it. */
    val start: Int,
    val end: Int,
    val text: String,
    val sentence: TextSpan,
    /** The paragraph around the sentence, without comments. */
    val paragraph: String,
    val rules: List<CheckedRule>
)

/** One entry of the model's reply. */
data class WordingReply(val sentence: Int, val text: String, val rules: List<String>)

/** The new text for the whole of [SentenceToReword.text], or why the answer cannot be used. */
sealed interface Reworded {
    data class Text(val text: String) : Reworded
    data class Refused(val reason: String) : Reworded
}

/**
 * The parts of suggested wording that read no file and call no model: which sentences to correct, what the model is
 * told, and whether its answer can be shown to the person. TypeScript: `rules/wording.ts`.
 */
object Wording {
    /** Sentences in one model call. */
    const val BATCH = 15

    /** At most this many values are listed in a call: those of the sentences, then the others. */
    private const val MAX_VALUES = 300

    /** The JSON Schema of the reply. */
    const val SCHEMA =
        """{"type":"object","properties":{"rewrites":{"type":"array","items":{"type":"object","properties":{"sentence":{"type":"integer"},"text":{"type":"string"},"rules":{"type":"array","items":{"type":"string"}}},"required":["sentence","text","rules"]}}},"required":["rewrites"]}"""

    private const val PREFIX = "% acadus:holds "
    private val SPACE_CHARS = JS_SPACE.removePrefix("[").removeSuffix("]")
    private val BLANK = Regex("\n[ \t\r]*\n")
    private val EMPTY_LINE = Regex("\n[ \t]*\n")
    private val VALUE_MACRO = Regex("""\\acadusvalue$JS_SPACE*\{([A-Za-z0-9_]+)\}""")
    private val COMMENT = Regex("""(?:^|[^\\])(?:\\\\)*%""")
    private val ENDS = Regex("""[.!?][})\]'"]*\z""")
    private val COMMAND = Regex("""\\(?:[A-Za-z@]+\*?|[^A-Za-z@$SPACE_CHARS])""")
    private val REFERENCE =
        Regex("""(?i)\\(?:[A-Za-z]*cite[A-Za-z]*|[A-Za-z]*ref|label|url|href)\*?(?:$JS_SPACE*\[[^\]]*\])*$JS_SPACE*\{[^{}]*\}""")
    private val SPACES = Regex("$JS_SPACE+")
    private val NUMBER = Regex("""[0-9]+(?:[.,][0-9]+)*""")
    private val INDENT = Regex("[ \t]*")

    private fun paragraphAround(text: String, at: Int): String {
        var start = 0
        var searchFrom = 0
        while (true) {
            val match = BLANK.find(text, searchFrom) ?: break
            if (match.range.first >= at) return RuleSentences.normalize(text.substring(start, match.range.first))
            start = match.range.last + 1
            searchFrom = match.range.last
        }
        return RuleSentences.normalize(text.substring(start))
    }

    /** The sentences of [text] with a broken rule that [wanted] picks, in order. [checked] are the text's rules. */
    fun sentences(text: String, checked: List<CheckedRule>, wanted: (CheckedRule) -> Boolean = { true }): List<SentenceToReword> =
        checked.filter { it.state == RuleState.BROKEN && wanted(it) }
            .mapNotNull { it.comment.sentence?.start }
            .distinct()
            .mapNotNull { at ->
                val above = checked.filter { it.comment.sentence?.start == at && !it.comment.misplaced }
                val first = above.firstOrNull() ?: return@mapNotNull null
                val sentence = first.comment.sentence ?: return@mapNotNull null
                val start = first.comment.commentStart
                SentenceToReword(
                    start, sentence.end, text.substring(start, sentence.end), sentence,
                    paragraphAround(text, sentence.start), above.filter { it.canonical != null }
                )
            }

    private fun valueIdsIn(text: String): List<String> = VALUE_MACRO.findAll(text).map { it.groupValues[1] }.toList()

    /** The user message of one call. */
    fun message(items: List<SentenceToReword>, ids: List<String>, lookup: (String) -> RuleValue): String {
        val used = items.flatMap { item -> valueIdsIn(item.paragraph) + item.rules.flatMap { it.ids } }
        val values = (used + ids).distinct().asSequence().mapNotNull { id ->
            val value = lookup(id) as? RuleValue.Value ?: return@mapNotNull null
            val raw = jsTrim(value.raw)
            if (value.shown == raw) "$id = $raw" else "$id = $raw (printed ${value.shown})"
        }.take(MAX_VALUES).toList()
        val sentences = items.mapIndexed { i, item ->
            val rules = item.rules.mapNotNull {
                when (it.state) {
                    RuleState.BROKEN -> "false now: ${it.canonical}"
                    RuleState.CANNOT_CHECK -> null
                    else -> "still true: ${it.canonical}"
                }
            }
            (listOf("Sentence ${i + 1}", item.sentence.text.replace("\r\n", "\n")) + rules + "Paragraph: ${item.paragraph}")
                .joinToString("\n")
        }
        return "Values:\n${values.joinToString("\n")}\n\n${sentences.joinToString("\n\n")}"
    }

    /** `\command` names, without the value macro. */
    private fun commandsIn(text: String): List<String> =
        COMMAND.findAll(text).map { it.value }.filter { it != "\\acadusvalue" }.toList()

    /** Citations, references, labels and links with their arguments, sorted. */
    private fun referencesIn(text: String): String =
        REFERENCE.findAll(text).map { it.value.replace(SPACES, "") }.sorted().joinToString("\n")

    /** Numbers a reader sees, so not those in the ids of values, citations and other arguments of commands. */
    private fun numbersIn(text: String): List<String> =
        NUMBER.findAll(text.replace(VALUE_MACRO, " ").replace(REFERENCE, " ")).map { it.value }.toList()

    private fun balanced(text: String): Boolean {
        var depth = 0
        var i = 0
        while (i < text.length) {
            when (text[i]) {
                '\\' -> i++
                '{' -> depth++
                '}' -> if (--depth < 0) return false
            }
            i++
        }
        return depth == 0
    }

    private fun hasComment(text: String) = COMMENT.containsMatchIn(text)

    /** Test one answer. Only what the program can vouch for reaches the person: the values make every rule in it true. */
    fun rewording(item: SentenceToReword, reply: WordingReply?, context: RuleContext): Reworded {
        fun refused(reason: String) = Reworded.Refused(reason)
        val none = "The model proposed no wording."
        val shape = "The proposal is not one LaTeX sentence."
        if (hasComment(item.sentence.text)) return refused("The sentence has a comment inside, so it is left to you.")
        if (reply == null) return refused(none)
        val before = item.sentence.text
        val eol = if ("\r\n" in item.text) "\r\n" else "\n"
        val after = jsTrim(reply.text).replace("\r\n", "\n")
        if (after.isEmpty()) return refused(none)
        if (RuleSentences.normalize(after) == RuleSentences.normalize(before)) return refused("The model left the sentence as it is.")
        if (EMPTY_LINE.containsMatchIn(after) || hasComment(after) || !balanced(after) ||
            (ENDS.containsMatchIn(before) && !ENDS.containsMatchIn(after))
        ) return refused(shape)
        valueIdsIn(after).firstOrNull { context.lookup(it) !is RuleValue.Value }
            ?.let { return refused("The proposal uses the unknown value $it.") }
        val had = commandsIn(before).toSet()
        commandsIn(after).firstOrNull { it !in had }?.let { return refused("The proposal adds the command $it.") }
        if (referencesIn(before) != referencesIn(after)) return refused("The proposal changes a citation or a reference.")
        val numbers = numbersIn(before).toSet()
        numbersIn(after).firstOrNull { it !in numbers }
            ?.let { return refused("The proposal types the number $it into the text.") }

        val kept = item.rules.filter { it.state != RuleState.BROKEN }.mapNotNull { it.canonical }
        val stated = mutableListOf<String>()
        for (rule in reply.rules) {
            val parsed = try {
                RuleParser.parse(rule)
            } catch (_: RuleSyntaxException) {
                return refused("The proposal states a rule that cannot be tested: ${jsTrim(rule)}.")
            }
            when (val outcome = RuleEvaluator.evaluate(parsed, context.lookup)) {
                is RuleOutcome.CannotCheck -> return refused("The proposal states a rule that cannot be tested: ${parsed.canonical}.")
                is RuleOutcome.Tested ->
                    if (!outcome.holds) return refused("The proposal states a claim that does not hold: ${parsed.canonical}.")
            }
            if (parsed.canonical !in kept && parsed.canonical !in stated) stated += parsed.canonical
        }

        // The broken rules give way to the new ones, and everything else above the sentence stays.
        val above = item.text.substring(0, item.sentence.start - item.start)
        val broken = item.rules.filter { it.state == RuleState.BROKEN }.map { it.comment.commentStart - item.start }.toSet()
        val indent = above.takeLastWhile { it == ' ' || it == '\t' }
        val lines = mutableListOf<String>()
        var at = 0
        for (line in above.dropLast(indent.length).split('\n').dropLast(1)) {
            val comment = at + INDENT.matchAt(line, 0)!!.value.length
            if (comment !in broken) lines += line.removeSuffix("\r")
            at += line.length + 1
        }
        lines += stated.map { "$indent$PREFIX$it" }
        // The text before the first rule on its line is not part of the item, so the first line starts without it.
        if (lines.isNotEmpty()) lines[0] = lines[0].trimStart(' ', '\t')
        val body = after.replace("\n", eol)
        val text = if (lines.isEmpty()) body else "${lines.joinToString(eol)}$eol$indent$body"

        // Read it back: every rule stands above the one sentence.
        val fits = RuleChecker.check(text, context).all { it.state != RuleState.BROKEN && it.comment.sentence?.end == text.length }
        if (!fits || (lines.isEmpty() && !oneSentence(body, context))) return refused(shape)
        return Reworded.Text(text)
    }

    private fun oneSentence(body: String, context: RuleContext): Boolean {
        val probe = "${PREFIX}1 < 2 + x\n$body"
        return RuleChecker.check(probe, context).firstOrNull()?.comment?.sentence?.end == probe.length
    }
}
