package io.acadus.engine.rules

/**
 * The language of text rules: comparisons (`< <= > >= == !=`), `a ~ b within t`, numbers, artifact ids,
 * `+ - * /`, parentheses, `min(...)`, `max(...)`, and `and`, `or`, `not`. It has no variables, loops or user
 * functions. The specification is `docs/agents/manuscript/text-rules.md`. TypeScript: `rules/parseRule.ts`.
 */
sealed class RuleNode {
    /** The offset of the node in the rule's text. */
    abstract val start: Int

    data class Number(override val start: Int, val value: Rational) : RuleNode()
    data class Name(override val start: Int, val id: String) : RuleNode()
    data class Negate(override val start: Int, val operand: RuleNode) : RuleNode()
    data class Arithmetic(override val start: Int, val op: String, val left: RuleNode, val right: RuleNode) : RuleNode()

    /** `min(...)` or `max(...)`. */
    data class Extreme(override val start: Int, val fn: String, val args: List<RuleNode>) : RuleNode()
    data class Compare(override val start: Int, val op: String, val left: RuleNode, val right: RuleNode) : RuleNode()
    data class Near(override val start: Int, val left: RuleNode, val right: RuleNode, val tolerance: RuleNode) : RuleNode()
    data class Not(override val start: Int, val operand: RuleNode) : RuleNode()

    /** `and` or `or`. */
    data class Logic(override val start: Int, val op: String, val left: RuleNode, val right: RuleNode) : RuleNode()

    internal val isTruth: Boolean get() = this is Compare || this is Near || this is Not || this is Logic

    internal fun at(start: Int): RuleNode = when (this) {
        is Number -> copy(start = start)
        is Name -> copy(start = start)
        is Negate -> copy(start = start)
        is Arithmetic -> copy(start = start)
        is Extreme -> copy(start = start)
        is Compare -> copy(start = start)
        is Near -> copy(start = start)
        is Not -> copy(start = start)
        is Logic -> copy(start = start)
    }
}

/**
 * A rule that was read. [canonical] is the rule with regular spacing, as in `a < min(b, c)`, so that spacing does
 * not make two rules of one. [ids] are the artifact ids the rule names, each once, in order of appearance.
 */
class ParsedRule(val node: RuleNode, val canonical: String, val ids: List<String>)

/** A rule that cannot be read. [position] is the 0-based offset into the rule's text. */
class RuleSyntaxException(message: String, val position: Int) : Exception(message)

object RuleParser {
    /** A longer rule, or one nested deeper, is refused. */
    private const val MAX_LENGTH = 2000
    private const val MAX_DEPTH = 100

    private val RESERVED = setOf("and", "or", "not", "within")
    private val NUMBER = Regex("""(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?""")
    private val WORD = Regex("""[A-Za-z0-9_]+""")
    private val SYMBOL = Regex("""<=|>=|==|!=|[<>+\-*/(),~]""")
    private val COMPARE_OPS = setOf("<", "<=", ">", ">=", "==", "!=")

    private enum class Type { NUMBER, WORD, SYMBOL, END }

    private class Token(val type: Type, val text: String, val at: Int)

    private fun tokenize(text: String): List<Token> {
        val tokens = mutableListOf<Token>()
        var at = 0
        while (at < text.length) {
            val char = text[at]
            if (char == ' ' || char == '\t' || char == '\r') {
                at++
                continue
            }
            val symbol = SYMBOL.matchAt(text, at)?.value
            if (symbol != null) {
                tokens += Token(Type.SYMBOL, symbol, at)
                at += symbol.length
                continue
            }
            // An artifact id may start with a digit (`3d_accuracy`), so the longer of the two readings wins.
            val number = NUMBER.matchAt(text, at)?.value.orEmpty()
            val word = WORD.matchAt(text, at)?.value.orEmpty()
            if (word.length > number.length) {
                tokens += Token(Type.WORD, word, at)
                at += word.length
                continue
            }
            if (number.isNotEmpty()) {
                tokens += Token(Type.NUMBER, number, at)
                at += number.length
                continue
            }
            if (char == '=') throw RuleSyntaxException("Use == to compare two values.", at)
            if (char == '%') throw RuleSyntaxException("Write a percentage as the number in the result file, without the % sign.", at)
            throw RuleSyntaxException("Unexpected '${String(Character.toChars(text.codePointAt(at)))}'.", at)
        }
        tokens += Token(Type.END, "", text.length)
        return tokens
    }

    private fun asNumber(node: RuleNode): RuleNode =
        if (node.isTruth) throw RuleSyntaxException("Expected a number here, found a comparison.", node.start) else node

    private fun asTruth(node: RuleNode): RuleNode =
        if (!node.isTruth) throw RuleSyntaxException("Expected a comparison here, such as a < b.", node.start) else node

    private class Parser(private val tokens: List<Token>) {
        private var index = 0
        private var depth = 0

        fun rule(): RuleNode {
            val node = or()
            val rest = peek()
            if (rest.type != Type.END) throw unexpected(rest)
            return asTruth(node)
        }

        private fun peek() = tokens[index]

        private fun take(): Token {
            val token = peek()
            if (token.type != Type.END) index++
            return token
        }

        private fun isWord(text: String) = peek().let { it.type == Type.WORD && it.text == text }

        private fun isSymbol(text: String) = peek().let { it.type == Type.SYMBOL && it.text == text }

        private fun unexpected(token: Token) =
            if (token.type == Type.END) RuleSyntaxException("The rule ends too early.", token.at)
            else RuleSyntaxException("Unexpected '${token.text}'.", token.at)

        private fun <T> nested(read: () -> T): T {
            if (++depth > MAX_DEPTH) throw RuleSyntaxException("The rule is nested too deeply.", peek().at)
            val result = read()
            depth--
            return result
        }

        private fun or(): RuleNode {
            var left = and()
            while (isWord("or")) {
                asTruth(left)
                take()
                left = RuleNode.Logic(left.start, "or", left, asTruth(and()))
            }
            return left
        }

        private fun and(): RuleNode {
            var left = not()
            while (isWord("and")) {
                asTruth(left)
                take()
                left = RuleNode.Logic(left.start, "and", left, asTruth(not()))
            }
            return left
        }

        private fun not(): RuleNode {
            if (!isWord("not")) return comparison()
            val start = take().at
            return RuleNode.Not(start, asTruth(nested { not() }))
        }

        private fun comparison(): RuleNode {
            val left = sum()
            val operator = peek()
            if (operator.type != Type.SYMBOL) return left
            val node = when (operator.text) {
                "~" -> {
                    asNumber(left)
                    take()
                    val right = asNumber(sum())
                    if (!isWord("within")) {
                        throw RuleSyntaxException("Expected within and a tolerance, such as a ~ b within 0.02.", peek().at)
                    }
                    take()
                    RuleNode.Near(left.start, left, right, asNumber(sum()))
                }
                in COMPARE_OPS -> {
                    asNumber(left)
                    take()
                    RuleNode.Compare(left.start, operator.text, left, asNumber(sum()))
                }
                else -> return left
            }
            val next = peek()
            if (next.type == Type.SYMBOL && (next.text == "~" || next.text in COMPARE_OPS)) {
                throw RuleSyntaxException("Join two comparisons with and: a < b and b < c.", next.at)
            }
            return node
        }

        private fun sum(): RuleNode {
            var left = product()
            while (isSymbol("+") || isSymbol("-")) {
                asNumber(left)
                val op = take().text
                left = RuleNode.Arithmetic(left.start, op, left, asNumber(product()))
            }
            return left
        }

        private fun product(): RuleNode {
            var left = unary()
            while (isSymbol("*") || isSymbol("/")) {
                asNumber(left)
                val op = take().text
                left = RuleNode.Arithmetic(left.start, op, left, asNumber(unary()))
            }
            return left
        }

        private fun unary(): RuleNode {
            if (!isSymbol("-")) return primary()
            val start = take().at
            return RuleNode.Negate(start, asNumber(nested { unary() }))
        }

        private fun primary(): RuleNode {
            val token = take()
            if (token.type == Type.NUMBER) {
                val value = Rational.parse(token.text) ?: throw RuleSyntaxException("The number is too long.", token.at)
                return RuleNode.Number(token.at, value)
            }
            if (token.type == Type.WORD && token.text !in RESERVED) {
                if ((token.text == "min" || token.text == "max") && isSymbol("(")) {
                    take()
                    val args = mutableListOf(argument())
                    while (isSymbol(",")) {
                        take()
                        args += argument()
                    }
                    close()
                    return RuleNode.Extreme(token.at, token.text, args)
                }
                return RuleNode.Name(token.at, token.text)
            }
            if (token.type == Type.SYMBOL && token.text == "(") {
                val inner = nested { or() }
                close()
                return inner.at(token.at)
            }
            throw unexpected(token)
        }

        private fun argument() = asNumber(nested { sum() })

        private fun close() {
            val token = take()
            if (token.type != Type.SYMBOL || token.text != ")") throw unexpected(token)
        }
    }

    private fun collectIds(node: RuleNode, ids: MutableSet<String>) {
        val children = when (node) {
            is RuleNode.Number -> emptyList()
            is RuleNode.Name -> {
                ids += node.id
                emptyList()
            }
            is RuleNode.Negate -> listOf(node.operand)
            is RuleNode.Not -> listOf(node.operand)
            is RuleNode.Extreme -> node.args
            is RuleNode.Near -> listOf(node.left, node.right, node.tolerance)
            is RuleNode.Arithmetic -> listOf(node.left, node.right)
            is RuleNode.Compare -> listOf(node.left, node.right)
            is RuleNode.Logic -> listOf(node.left, node.right)
        }
        children.forEach { collectIds(it, ids) }
    }

    private fun spaced(tokens: List<String>): String = buildString {
        tokens.forEachIndexed { i, token ->
            val before = tokens.getOrNull(i - 1)
            val tight = before == null || before == "(" || token == ")" || token == "," ||
                (token == "(" && (before == "min" || before == "max"))
            if (!tight) append(' ')
            append(token)
        }
    }

    /** Reads the text of a rule. Throws [RuleSyntaxException] with the place of the first error. */
    fun parse(text: String): ParsedRule {
        if (text.length > MAX_LENGTH) throw RuleSyntaxException("The rule is too long.", MAX_LENGTH)
        val tokens = tokenize(text)
        if (tokens.size == 1) throw RuleSyntaxException("The rule is empty.", 0)
        val node = Parser(tokens).rule()
        val ids = LinkedHashSet<String>()
        collectIds(node, ids)
        if (ids.isEmpty()) throw RuleSyntaxException("The rule names no value. Use the id of a tracked value.", 0)
        return ParsedRule(node, spaced(tokens.dropLast(1).map { it.text }), ids.toList())
    }
}
