package io.acadus.engine.rules

import io.acadus.engine.runformat.sha256Hash

/** A sentence of a paragraph to check; [rules] are the rules above it, in the stored form. */
data class CheckSentence(val text: String, val start: Int, val end: Int, val rules: List<String>)

/** A paragraph that uses tracked values; [ids] are the ones it uses, in order. */
data class CheckParagraph(val text: String, val start: Int, val end: Int, val sentences: List<CheckSentence>, val ids: List<String>)

/** One entry of the model's reply. */
data class CheckReplyFinding(val sentence: String, val rule: String, val claim: String)

/**
 * What a paragraph's reading found, as `.acadus/text-check.json` stores it until a person decides. [sentence] is
 * without comments and with single spaces, [rule] is in the stored form and empty for a claim that no rule can
 * state, and [claim] is what the sentence says, in the model's words.
 */
data class StoredFinding(val sentence: String, val rule: String, val claim: String)

/** [findings] per paragraph of the batch; [unusable] counts the entries that were dropped. */
data class FindingsOfReply(val findings: List<List<StoredFinding>>, val unusable: Int)

/** Replaces `[start, end)` with [newText]. */
data class RuleEdit(val start: Int, val end: Int, val newText: String)

/** A rule to write above the sentence [sentence]. */
data class RuleAt(val sentence: String, val rule: String)

/** [placed] says for each rule asked for whether it has a place. */
data class RuleInsertion(val edits: List<RuleEdit>, val placed: List<Boolean>)

/**
 * The parts of Check text that read no file and call no model: which paragraphs to read, what the model is told,
 * what its reply means, and where a rule goes. TypeScript: `rules/textCheck.ts`.
 */
object TextCheck {
    /** Raised when the question changes, so that every paragraph is read again. */
    private const val KEY_VERSION = 1

    /** Paragraphs in one model call. */
    const val BATCH_PARAGRAPHS = 15

    /** A call holds at most this much manuscript text, unless one paragraph alone is longer. */
    const val BATCH_CHARACTERS = 30_000

    /** At most this many values are listed in a call: those of the paragraphs, then the others. */
    const val MAX_VALUES = 300

    /** The JSON Schema of the reply. */
    const val SCHEMA =
        """{"type":"object","properties":{"findings":{"type":"array","items":{"type":"object","properties":{"sentence":{"type":"string"},"rule":{"type":"string"},"claim":{"type":"string"}},"required":["sentence","rule","claim"]}}},"required":["findings"]}"""

    private const val PREFIX = "% acadus:holds "
    private val BLANK = Regex("\n[ \t\r]*\n")
    private val VALUE_MACRO = Regex("""\\acadusvalue$JS_SPACE*\{([A-Za-z0-9_]+)\}""")
    private val NUMBERED = Regex("""\[?([0-9]{1,4})\.([0-9]{1,4})\]?""")
    private val SPACES = Regex("$JS_SPACE+")
    private val INDENT = Regex("[ \t]*")

    private fun parsed(rule: String): ParsedRule? = try {
        RuleParser.parse(rule)
    } catch (_: RuleSyntaxException) {
        null
    }

    /** The paragraphs of a LaTeX text (between blank lines) that use a tracked value. */
    fun paragraphs(text: String, isValue: (String) -> Boolean): List<CheckParagraph> {
        if ("\\acadusvalue" !in text) return emptyList()
        val rules = RuleSentences.findRules(text)
        val paragraphs = mutableListOf<CheckParagraph>()
        var start = 0
        var searchFrom = 0
        while (start <= text.length) {
            val match = BLANK.find(text, searchFrom)
            val end = match?.range?.first ?: text.length
            val sentences = RuleSentences.sentencesIn(text, start, end)
            val uses = sentences.joinToString("\n") { RuleSentences.normalize(it.text) }
            val ids = VALUE_MACRO.findAll(uses).map { it.groupValues[1] }.distinct().filter(isValue).toList()
            if (ids.isNotEmpty()) {
                paragraphs += CheckParagraph(
                    text.substring(start, end), start, end,
                    sentences.map { sentence ->
                        CheckSentence(
                            sentence.text, sentence.start, sentence.end,
                            rules.filter { it.sentence?.start == sentence.start && !it.misplaced }
                                .mapNotNull { parsed(it.rule)?.canonical }
                        )
                    },
                    ids
                )
            }
            if (match == null) break
            // The second line break may open the next blank line.
            searchFrom = match.range.last
            start = match.range.last + 1
        }
        return paragraphs
    }

    /**
     * What a paragraph was read as: its text without comments and the values it uses. The same key means that a new
     * reading would answer the same question, so rules added above a sentence do not count as a change.
     */
    fun paragraphKey(paragraph: CheckParagraph, lookup: (String) -> RuleValue): String {
        val values = paragraph.ids.map { id ->
            val value = lookup(id)
            "$id=${if (value is RuleValue.Value) jsTrim(value.raw) else "missing"}"
        }
        val sentences = paragraph.sentences.map { RuleSentences.normalize(it.text) }
        return sha256Hash((listOf("v$KEY_VERSION") + values + sentences).joinToString("\n").toByteArray(Charsets.UTF_8))
    }

    /** Groups paragraphs into model calls, in order. */
    fun <T> batches(items: List<T>, paragraphOf: (T) -> CheckParagraph): List<List<T>> {
        val batches = mutableListOf<MutableList<T>>()
        var size = 0
        for (item in items) {
            val length = paragraphOf(item).text.length
            val last = batches.lastOrNull()
            if (last != null && last.size < BATCH_PARAGRAPHS && size + length <= BATCH_CHARACTERS) {
                last += item
                size += length
            } else {
                batches += mutableListOf(item)
                size = length
            }
        }
        return batches
    }

    /** The user message of one call. [ids] are all tracked values; those of the batch come first. */
    fun message(batch: List<CheckParagraph>, ids: List<String>, lookup: (String) -> RuleValue): String {
        val values = (batch.flatMap { it.ids } + ids).distinct().asSequence().mapNotNull { id ->
            val value = lookup(id) as? RuleValue.Value ?: return@mapNotNull null
            val raw = jsTrim(value.raw)
            if (value.shown == raw) "$id = $raw" else "$id = $raw (printed ${value.shown})"
        }.take(MAX_VALUES).toList()
        val paragraphs = batch.mapIndexed { p, paragraph ->
            val lines = paragraph.sentences.flatMapIndexed { s, sentence ->
                listOf("[${p + 1}.${s + 1}] ${RuleSentences.normalize(sentence.text)}") + sentence.rules.map { "rule: $it" }
            }
            (listOf("Paragraph ${p + 1}") + lines).joinToString("\n")
        }
        return "Values:\n${values.joinToString("\n")}\n\n${paragraphs.joinToString("\n\n")}"
    }

    /** Keeps the entries of a reply that name a sentence and hold a rule that can be tested. The model's word counts for no verdict. */
    fun findings(reply: List<CheckReplyFinding>, batch: List<CheckParagraph>, lookup: (String) -> RuleValue): FindingsOfReply {
        val findings = batch.map { mutableListOf<StoredFinding>() }
        var unusable = 0
        for (entry in reply) {
            val match = NUMBERED.matchEntire(jsTrim(entry.sentence))
            val p = match?.let { it.groupValues[1].toInt() - 1 } ?: -1
            val sentence = match?.let { batch.getOrNull(p)?.sentences?.getOrNull(it.groupValues[2].toInt() - 1) }
            val target = findings.getOrNull(p)
            if (sentence == null || target == null) {
                unusable++
                continue
            }
            val text = RuleSentences.normalize(sentence.text)
            val claim = jsTrim(entry.claim.replace(SPACES, " "))
            if (jsTrim(entry.rule).isEmpty()) {
                if (claim.isEmpty()) unusable++
                else if (target.none { it.sentence == text && it.claim == claim }) target += StoredFinding(text, "", claim)
                continue
            }
            // The stored form is read again here, so that a rule which only fails in that form is dropped too.
            val rule = parsed(entry.rule)?.canonical?.let { parsed(it) }
            if (rule == null || RuleEvaluator.evaluate(rule, lookup) is RuleOutcome.CannotCheck) {
                unusable++
                continue
            }
            val known = rule.canonical in sentence.rules || target.any { it.sentence == text && it.rule == rule.canonical }
            if (!known) target += StoredFinding(text, rule.canonical, claim)
        }
        return FindingsOfReply(findings, unusable)
    }

    /** The edit that puts comment lines above the sentence that starts at [start]. */
    private fun insertionAt(text: String, start: Int, rules: List<String>): RuleEdit {
        val eol = if ("\r\n" in text) "\r\n" else "\n"
        val line = text.lastIndexOf('\n', start - 1) + 1
        val indent = INDENT.matchAt(text.substring(line, start), 0)?.value.orEmpty()
        val comments = rules.joinToString("") { "$indent$PREFIX$it$eol" }
        if (line + indent.length == start) return RuleEdit(line, line, comments)
        // The sentence starts behind another one on its line. TeX reads the line break as the space it replaces, and
        // without a space a percent sign keeps the break from adding one.
        var space = start
        while (space > line && (text[space - 1] == ' ' || text[space - 1] == '\t')) space--
        val glue = if (space == start) "%" else ""
        return RuleEdit(space, start, "$glue$eol$comments$indent")
    }

    private fun apply(text: String, edit: RuleEdit) = text.substring(0, edit.start) + edit.newText + text.substring(edit.end)

    /**
     * Where to write each rule: on its own line above the first sentence with that text. Each place is tried out: the
     * rule must be found again above the same sentence, and the text without comments must not change.
     */
    fun insert(text: String, items: List<RuleAt>): RuleInsertion {
        val places = HashMap<String, Int>()
        var start = 0
        while (start < text.length) {
            val match = BLANK.find(text, start)
            val end = match?.range?.first ?: text.length
            for (sentence in RuleSentences.sentencesIn(text, start, end)) {
                places.putIfAbsent(RuleSentences.normalize(sentence.text), sentence.start)
            }
            start = match?.let { it.range.last + 1 } ?: text.length
        }
        val before = RuleSentences.normalize(text)
        val wanted = sortedMapOf<Int, MutableList<String>>()
        val placed = items.map { (sentence, rule) ->
            val at = places[sentence] ?: return@map false
            val tried = apply(text, insertionAt(text, at, listOf(rule)))
            val found = RuleSentences.findRules(tried).any {
                it.rule == rule && !it.misplaced && it.sentence != null && RuleSentences.normalize(it.sentence.text) == sentence
            }
            if (!found || RuleSentences.normalize(tried) != before) return@map false
            val rules = wanted.getOrPut(at) { mutableListOf() }
            if (rule !in rules) rules += rule
            true
        }
        return RuleInsertion(wanted.map { (at, rules) -> insertionAt(text, at, rules) }, placed)
    }
}
