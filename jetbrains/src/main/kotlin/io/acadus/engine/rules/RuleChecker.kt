package io.acadus.engine.rules

import io.acadus.engine.runformat.sha256Hash

/**
 * `holds`, `broken` (the values contradict the rule), `cannot_check` (a value is missing, so nothing is known),
 * `needs_review` (the rule holds, but a person has not accepted it for the sentence as it is now), `invalid`
 * (the rule cannot be read).
 */
enum class RuleState {
    HOLDS, BROKEN, CANNOT_CHECK, NEEDS_REVIEW, INVALID;

    val wireName: String get() = name.lowercase()
}

/**
 * A rule that a person accepted for a sentence, as `.acadus/rules.json` stores it: the rule with one space
 * between tokens, and `sha256:<hex>` of the sentence without comments and with single spaces.
 */
data class AcceptedRule(val rule: String, val sentence: String)

/** What a text's rules are tested against. */
class RuleContext(
    val lookup: (String) -> RuleValue,
    val accepted: List<AcceptedRule>,
    /** The declared ids in manifest order, for a caller that lists them. */
    val ids: List<String> = emptyList()
)

data class CheckedRule(
    val comment: RuleComment,
    val state: RuleState,
    /** One or more sentences for a person. Empty when the rule holds and is accepted. */
    val message: String,
    /** Values the rule compares that differ but print the same. */
    val warnings: List<String> = emptyList(),
    /** The rule in the form that is stored, or null when it cannot be read. */
    val canonical: String? = null,
    /** The fingerprint of the sentence, or null without a sentence. */
    val fingerprint: String? = null,
    val ids: List<String> = emptyList(),
    /** For an `invalid` rule, the offset of the error in the whole text. */
    val errorAt: Int? = null
)

/** TypeScript: `rules/checkRules.ts`. */
object RuleChecker {
    private const val ALSO_CHANGED = "The sentence also changed since its rule was accepted."
    private const val IS_NEW = "This rule is new. Accept it if it says what the sentence claims."
    private const val CHANGED = "The sentence changed since its rule was accepted. Accept the rule again if it still fits."
    private const val NO_SENTENCE = "No sentence follows this rule."
    private const val MISPLACED = "Put the rule on a line of its own above the sentence."

    fun fingerprint(sentence: String): String = sha256Hash(RuleSentences.normalize(sentence).toByteArray(Charsets.UTF_8))

    private fun describeValues(rule: ParsedRule, lookup: (String) -> RuleValue): String = rule.ids.joinToString(", ") { id ->
        val value = lookup(id)
        "$id is ${if (value is RuleValue.Value) jsTrim(value.raw) else "missing"}"
    }

    private fun checkOne(comment: RuleComment, context: RuleContext): CheckedRule {
        val fingerprint = comment.sentence?.let { fingerprint(it.text) }
        val rule = try {
            RuleParser.parse(comment.rule)
        } catch (error: RuleSyntaxException) {
            return CheckedRule(
                comment, RuleState.INVALID, error.message.orEmpty(),
                fingerprint = fingerprint, errorAt = comment.start + error.position
            )
        }
        val known = CheckedRule(comment, RuleState.HOLDS, "", canonical = rule.canonical, fingerprint = fingerprint, ids = rule.ids)
        if (comment.misplaced) return known.copy(state = RuleState.INVALID, message = MISPLACED, errorAt = comment.commentStart)
        if (fingerprint == null) return known.copy(state = RuleState.CANNOT_CHECK, message = NO_SENTENCE)
        val outcome = when (val result = RuleEvaluator.evaluate(rule, context.lookup)) {
            is RuleOutcome.CannotCheck -> return known.copy(state = RuleState.CANNOT_CHECK, message = result.reasons.joinToString(" "))
            is RuleOutcome.Tested -> result
        }
        val entries = context.accepted.filter { it.rule == rule.canonical }
        val isAccepted = entries.any { it.sentence == fingerprint }
        val tested = known.copy(warnings = outcome.warnings)
        if (!outcome.holds) {
            val message = "This claim does not hold: ${rule.canonical} (${describeValues(rule, context.lookup)})."
            val changed = !isAccepted && entries.isNotEmpty()
            return tested.copy(state = RuleState.BROKEN, message = if (changed) "$message $ALSO_CHANGED" else message)
        }
        if (isAccepted) return tested
        return tested.copy(state = RuleState.NEEDS_REVIEW, message = if (entries.isNotEmpty()) CHANGED else IS_NEW)
    }

    /** Tests every rule of a LaTeX text. Pure: no file is read and no model is called. */
    fun check(text: String, context: RuleContext): List<CheckedRule> =
        RuleSentences.findRules(text).map { checkOne(it, context) }
}
