package com.jetbrains.acadus.engine.latex

/** Pure check for whether a `.bib` file is actually wired into a LaTeX document via BibTeX or biblatex. */
object LaTeXBibliographyCheck {

    private val bibliographyPattern = Regex("""\\bibliography\{([^}]*)}""")
    private val addBibResourcePattern = Regex("""\\addbibresource(?:\[[^]]*])?\{([^}]*)}""")

    /** True if any of [sources] declares [bibFileName] (e.g. "references.bib") via `\bibliography{}` or `\addbibresource{}`. */
    fun isDeclared(sources: List<String>, bibFileName: String): Boolean =
        bibFileName.removeSuffix(".bib") in declaredNames(sources).map { it.removeSuffix(".bib") }

    /** Every `.bib` path [sources] declare, in declaration order, as written (relative to the root document) with `.bib` appended where omitted. */
    fun declaredBibFiles(sources: List<String>): List<String> =
        declaredNames(sources).map { if (it.endsWith(".bib")) it else "$it.bib" }.distinct()

    private fun declaredNames(sources: List<String>): List<String> = sources.flatMap { source ->
        val bibliography = bibliographyPattern.findAll(source).flatMap { it.groupValues[1].split(",") }
        val addBibResource = addBibResourcePattern.findAll(source).map { it.groupValues[1] }
        (bibliography + addBibResource).map { it.trim() }.filter { it.isNotEmpty() }
    }
}
