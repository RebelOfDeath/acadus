package io.acadus.engine.tikz

/** The generated numbers of the paper (`\acadusvalue{id}`) in pictures. Port of `core/src/tikz/values.ts`. */
object TikzValues {

    private val MACRO = Regex("""\\acadusvalue\s*\{([A-Za-z0-9_]+)\}""")

    /** The ids that [text] asks for, each once, sorted. */
    fun referenced(text: String): List<String> = MACRO.findAll(text).map { it.groupValues[1] }.toSortedSet().toList()

    /** [text] with each known value written in place of its macro. */
    fun substitute(text: String, values: Map<String, String>): String =
        MACRO.replace(text) { m -> values[m.groupValues[1]]?.let { "{$it}" } ?: m.value }

    /**
     * `\acadusvalue` for the diagram engine, which reads no packages and no `\csname`: one comparison per id that
     * the picture uses. An id without a value shows as `??`, as in a compile. The document keeps the macro.
     */
    fun definitions(ids: List<String>, values: Map<String, String>): String {
        var chain = "{??}"
        for (id in ids.asReversed()) {
            val value = values[id] ?: continue
            chain = "{\\ifthenelse{\\equal{#1}{$id}}{$value}$chain}"
        }
        return "\\newcommand{\\acadusvalue}[1]$chain"
    }
}
