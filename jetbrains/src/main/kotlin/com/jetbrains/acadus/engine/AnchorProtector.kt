package com.jetbrains.acadus.engine

/**
 * Masks Acadus HTML anchor comments with opaque sentinel tokens before sending text to an AI
 * backend, then restores them afterward. Mirrors [latex.LaTeXRewriteProtector].
 *
 * Input:  "accuracy was <!--acadus:value id=acc-->92%<!--/acadus:value--> on the test set."
 * Masked: "accuracy was ⟦A0⟧92%⟦A1⟧ on the test set."
 * After AI rewrite + restore: anchors are back verbatim; only prose changed.
 */
object AnchorProtector {

    private val ANCHOR_PATTERN = Regex("""<!--\s*/?acadus:[^-]*-->""")

    data class Protected(val masked: String, val spans: List<String>)

    fun protect(text: String): Protected {
        val spans = mutableListOf<String>()
        val masked = ANCHOR_PATTERN.replace(text) { match ->
            val index = spans.size
            spans.add(match.value)
            "⟦A$index⟧"
        }
        return Protected(masked, spans)
    }

    fun restore(maskedText: String, spans: List<String>): String {
        var result = maskedText
        for ((index, original) in spans.withIndex()) {
            result = result.replace("⟦A$index⟧", original)
        }
        return result
    }
}
