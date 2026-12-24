package io.acadus.engine.rules

/** What a rule's name stands for. */
sealed class RuleValue {
    /** [raw] is the extracted text before the display format, [shown] the text in the paper. */
    data class Value(val raw: String, val shown: String) : RuleValue()
    object Missing : RuleValue()
    object Figure : RuleValue()
    object Unknown : RuleValue()
}

sealed class RuleOutcome {
    /** The rule could be tested. [warnings] are pairs of values that differ but print the same, as sentences. */
    data class Tested(val holds: Boolean, val warnings: List<String>) : RuleOutcome()
    data class CannotCheck(val reasons: List<String>) : RuleOutcome()
}

object RuleEvaluator {
    private const val MAX_QUOTED = 40

    /** The one artifact a number is, for a plain name and for the pick of `min` and `max`. */
    private class Source(val id: String, val shown: String)

    private class Quantity(val value: Rational, val source: Source? = null)

    private class DivisionByZero : RuntimeException()

    private fun problemOf(id: String, value: RuleValue): String? = when (value) {
        RuleValue.Unknown -> "Unknown id '$id'."
        RuleValue.Figure -> "'$id' is a figure and has no value."
        RuleValue.Missing -> "'$id' has no value yet."
        is RuleValue.Value ->
            if (Rational.parse(value.raw) == null) "The value of '$id' is not a number: ${value.raw.take(MAX_QUOTED)}." else null
    }

    /**
     * Tests a rule against the values. Every name must have a number, even in a part of an `or` that would not
     * matter, so that a rule is never reported as holding while part of it could not be read.
     * TypeScript: `rules/evaluateRule.ts`.
     */
    fun evaluate(rule: ParsedRule, lookup: (String) -> RuleValue): RuleOutcome {
        val numbers = HashMap<String, Quantity>()
        val reasons = mutableListOf<String>()
        for (id in rule.ids) {
            val value = lookup(id)
            val problem = problemOf(id, value)
            if (problem != null) reasons += problem
            else if (value is RuleValue.Value) numbers[id] = Quantity(Rational.parse(value.raw)!!, Source(id, value.shown))
        }
        if (reasons.isNotEmpty()) return RuleOutcome.CannotCheck(reasons)

        val warnings = LinkedHashSet<String>()

        fun number(node: RuleNode): Quantity = when (node) {
            is RuleNode.Number -> Quantity(node.value)
            is RuleNode.Name -> numbers.getValue(node.id)
            is RuleNode.Negate -> Quantity(-number(node.operand).value)
            is RuleNode.Arithmetic -> {
                val left = number(node.left).value
                val right = number(node.right).value
                Quantity(
                    when (node.op) {
                        "+" -> left + right
                        "-" -> left - right
                        "*" -> left * right
                        else -> if (right.isZero) throw DivisionByZero() else left / right
                    }
                )
            }
            is RuleNode.Extreme -> {
                val wanted = if (node.fn == "min") -1 else 1
                node.args.map { number(it) }.reduce { best, next -> if (next.value.compareTo(best.value) == wanted) next else best }
            }
            else -> error("Not a number: $node")
        }

        fun truth(node: RuleNode): Boolean = when (node) {
            is RuleNode.Logic -> {
                // Both sides are always tested, so a division by zero or a warning on either side is seen.
                val left = truth(node.left)
                val right = truth(node.right)
                if (node.op == "and") left && right else left || right
            }
            is RuleNode.Not -> !truth(node.operand)
            is RuleNode.Near -> {
                val gap = number(node.left).value - number(node.right).value
                gap.abs() <= number(node.tolerance).value
            }
            is RuleNode.Compare -> {
                val left = number(node.left)
                val right = number(node.right)
                val order = left.value.compareTo(right.value)
                if (order != 0 && left.source != null && right.source != null && left.source.shown == right.source.shown) {
                    warnings += "${left.source.id} and ${right.source.id} differ, but both print as ${left.source.shown}."
                }
                when (node.op) {
                    "<" -> order < 0
                    "<=" -> order <= 0
                    ">" -> order > 0
                    ">=" -> order >= 0
                    "==" -> order == 0
                    else -> order != 0
                }
            }
            else -> error("Not a comparison: $node")
        }

        return try {
            val holds = truth(rule.node)
            RuleOutcome.Tested(holds, warnings.toList())
        } catch (_: DivisionByZero) {
            RuleOutcome.CannotCheck(listOf("The rule divides by zero."))
        }
    }
}
