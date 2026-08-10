package com.jetbrains.acadus.engine.latex

/** Pure check for whether a `.bib` file is actually wired into a LaTeX document via BibTeX or biblatex. */
object LaTeXBibliographyCheck {

    private val bibliographyPattern = Regex("""\\bibliography\{([^}]*)}""")
    private val addBibResourcePattern = Regex("""\\addbibresource(?:\[[^]]*])?\{([^}]*)}""")

    /** True if any of [sources] declares [bibFileName] (e.g. "references.bib") via `\bibliography{}` or `\addbibresource{}`. */
    fun isDeclared(sources: List<String>, bibFileName: String): Boolean {
        val target = bibFileName.removeSuffix(".bib")

        val bibliographyNames = sources.flatMap { bibliographyPattern.findAll(it) }
            .flatMap { it.groupValues[1].split(",") }
            .map { it.trim().removeSuffix(".bib") }
        if (target in bibliographyNames) return true

        val addBibResourceNames = sources.flatMap { addBibResourcePattern.findAll(it) }
            .map { it.groupValues[1].trim().removeSuffix(".bib") }
        return target in addBibResourceNames
    }
}
