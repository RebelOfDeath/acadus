package io.acadus.engine.tikz

/** A width of the paper's layout, offered as a guide on the canvas. Port of `core/src/tikz/paperWidths.ts`. */
data class TikzPaperWidth(val label: String, val widthPt: Double)

object TikzPaperWidths {
    private fun inches(value: Double): Double = Math.round(value * 72.27 * 100) / 100.0

    private fun oneColumn(text: Double) = listOf(TikzPaperWidth("Text width", text))
    private fun twoColumns(column: Double, text: Double) =
        listOf(TikzPaperWidth("Column width", column), TikzPaperWidth("Text width", text))

    private val GEOMETRY = Regex("""\\usepackage\s*(\[[^\]]*\])?\s*\{[^}]*\bgeometry\b""")
    private val PACKAGES = Regex("""\\usepackage\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}""")
    private val CLASS = Regex("""\\documentclass\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}""")

    /**
     * The widths of common venue styles and classes, read from a preamble. Empty when the layout is not one of
     * these, or when the preamble changes it with `geometry`.
     */
    fun of(preamble: String): List<TikzPaperWidth> {
        val text = TikzTex.stripComments(preamble)
        if (GEOMETRY.containsMatchIn(text)) return emptyList()
        val packages = PACKAGES.findAll(text).flatMap { it.groupValues[1].split(',') }.map { it.trim() }.toList()
        fun used(pattern: String): Boolean = Regex(pattern).let { regex -> packages.any { regex.matches(it) } }

        if (used("""(neurips|nips)_?\d*""")) return oneColumn(inches(5.5))
        if (used("""iclr\d{4}(_conference)?""")) return oneColumn(inches(5.5))
        if (used("""icml\d{4}""")) return twoColumns(inches(3.25), inches(6.75))
        if (used("""aaai\d*""")) return twoColumns(inches(3.3), inches(7.0))
        if (used("""(acl|naaclhlt|emnlp)(\d{4})?""")) return twoColumns(inches(3.25), inches(6.75))

        val match = CLASS.find(text) ?: return emptyList()
        val options = match.groupValues[1].split(',').map { it.trim() }
        return when (match.groupValues[2].trim()) {
            // The conference and 10 pt journal layouts on US letter.
            "IEEEtran" -> if ("onecolumn" in options) emptyList() else twoColumns(252.0, 516.0)
            "acmart" -> when {
                "sigconf" in options || "sigplan" in options -> twoColumns(241.15, 506.3)
                "acmsmall" in options -> oneColumn(395.82)
                else -> emptyList()
            }
            "llncs" -> oneColumn(347.12)
            else -> emptyList()
        }
    }
}
