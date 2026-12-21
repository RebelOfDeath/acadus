package io.acadus.engine.latex

data class ProtectedSentence(
    val masked: String,
    val spans: Map<String, String>,
    val isFullyMath: Boolean
)

object LaTeXRewriteProtector {

    private val DISPLAY_MATH_BRACKET = Regex("""\\\[.+?\\]""", RegexOption.DOT_MATCHES_ALL)
    private val DISPLAY_MATH_ENV = Regex(
        """\\begin\{(equation\*?|align\*?|gather\*?|multline\*?|displaymath)\}.*?\\end\{\1\}""",
        RegexOption.DOT_MATCHES_ALL
    )
    private val INLINE_MATH_PAREN = Regex("""\\\(.+?\\\)""", RegexOption.DOT_MATCHES_ALL)
    private val INLINE_MATH_DOLLAR = Regex("""(?<!\\)\$(?!\$).+?(?<!\\)\$""", RegexOption.DOT_MATCHES_ALL)

    private val CITE_COMMANDS = Regex(
        """\\(?:cite|parencite|textcite|autocite|citeauthor|citeyear|citealt|citep|citet)\s*(?:\[[^\]]*\])?\s*\{[^}]+\}"""
    )
    private val REF_COMMANDS = Regex(
        """\\(?:ref|eqref|cref|Cref|pageref|autoref|nameref|label)\s*\{[^}]+\}"""
    )
    private val ACADUS_MACROS = Regex("""\\acadusvalue\s*\{[^}]+\}""")
    private val GENERIC_COMMANDS = Regex("""\\[a-zA-Z]+\s*(?:\[[^\]]*\])?\s*\{[^}]*\}""")

    fun protect(sentence: String): ProtectedSentence {
        val isFullyMath = isEntirelyMathMode(sentence)
        if (isFullyMath) {
            return ProtectedSentence(sentence, emptyMap(), true)
        }

        var masked = sentence
        val spans = mutableMapOf<String, String>()
        var counter = 0

        fun replaceSpans(pattern: Regex) {
            masked = pattern.replace(masked) { match ->
                counter++
                val placeholder = "«P${counter}»"
                spans[placeholder] = match.value
                placeholder
            }
        }

        replaceSpans(DISPLAY_MATH_ENV)
        replaceSpans(DISPLAY_MATH_BRACKET)
        replaceSpans(INLINE_MATH_PAREN)
        replaceSpans(INLINE_MATH_DOLLAR)
        replaceSpans(CITE_COMMANDS)
        replaceSpans(REF_COMMANDS)
        replaceSpans(ACADUS_MACROS)
        replaceSpans(GENERIC_COMMANDS)

        return ProtectedSentence(masked, spans, false)
    }

    fun restore(rewritten: String, spans: Map<String, String>): String {
        var result = rewritten
        // A later span can contain an earlier placeholder (a \caption around a masked \acadusvalue),
        // so the spans go back newest first.
        for ((placeholder, original) in spans.entries.reversed()) {
            result = result.replace(placeholder, original)
        }
        return result
    }

    private fun isEntirelyMathMode(sentence: String): Boolean {
        val trimmed = sentence.trim()
        if (trimmed.startsWith("$") && trimmed.endsWith("$") && trimmed.length > 2) {
            val inner = trimmed.substring(1, trimmed.length - 1)
            if (!inner.contains("$")) return true
        }
        if (trimmed.startsWith("\\[") && trimmed.endsWith("\\]")) return true
        if (trimmed.startsWith("\\(") && trimmed.endsWith("\\)")) return true
        if (trimmed.matches(Regex("""\\begin\{(equation\*?|align\*?|gather\*?|displaymath)\}.*\\end\{\1\}""", RegexOption.DOT_MATCHES_ALL))) {
            return true
        }
        return false
    }
}
