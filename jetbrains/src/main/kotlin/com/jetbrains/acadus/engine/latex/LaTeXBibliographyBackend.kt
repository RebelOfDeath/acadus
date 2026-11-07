package com.jetbrains.acadus.engine.latex

/**
 * Why the bibliography step (biber or bibtex) of a latexmk run failed.
 *
 * latexmk still exits with a PDF when only the bibliography step failed, so without this the
 * compile looks successful while every `\cite` in the PDF is undefined.
 */
data class BibliographyBackendFailure(
    /** The rule's program as latexmk names it: `biber`, `bibtex`, `bibtex8`, ... */
    val tool: String,
    /** The tool's own error line, or latexmk's summary of it; null when neither said anything useful. */
    val detail: String?,
    /** True when biber never started because its universal binary could not unpack itself with lipo. */
    val lipoSelfExtraction: Boolean,
    /** The architecture biber tried to unpack (`arm64`, `x86_64`), when [lipoSelfExtraction]. */
    val arch: String? = null
) {
    /** One readable paragraph for the compile notification and the agent tools. */
    fun message(): String = when {
        lipoSelfExtraction -> "Biber could not start, so every citation in the PDF is undefined. " + LIPO_EXPLANATION
        else -> {
            val name = if (tool.startsWith("biber")) "Biber" else "BibTeX"
            "$name failed, so citations in the PDF may be undefined" + (detail?.let { ": $it" } ?: ".")
        }
    }

    companion object {
        const val LIPO_EXPLANATION =
            "TeX Live ships biber for macOS as a universal binary that unpacks its native slice on every run " +
                "with `lipo -extract_family`, which the lipo in recent Xcode versions no longer accepts. " +
                "A thin copy made with `lipo <biber> -thin <arch> -output <file>` runs normally."
    }
}

/** Reads a latexmk run's output (and the run's .blg) for a failed bibliography step. Pure, so it is testable. */
object BibliographyBackendDiagnosis {

    private const val TOOLS = """biber|bibtex8|bibtexu|upbibtex|pbibtex|bibtex"""

    /** latexmk: `Latexmk: Error return from 'biber report'`. */
    private val errorReturn = Regex("""Latexmk: Error return from '($TOOLS)\b[^']*'""")

    /** latexmk's "Collected error summary" entries: `  bibtex report: Bibtex errors: See file 'report.blg'`. */
    private val summaryLine = Regex("""^\s*($TOOLS) [^:\n]+: (.+)$""", RegexOption.MULTILINE)

    /** What the universal biber prints when its self-extraction fails. */
    private val lipoFailure = Regex("""biber: extracting (\S+) binary with lipo failed""")

    /** biber's own errors, in its stdout and .blg: `[45] Utils.pm:410> ERROR - Cannot find 'refs.bib'!`. */
    private val biberError = Regex("""\bERROR - (.+)$""", RegexOption.MULTILINE)

    /** bibtex's own error lines in its .blg; warnings (`Warning--...`) are deliberately not matched. */
    private val bibtexError = Regex(
        """^(I couldn't open .+|I found no .+|.+---line \d+ of file .+|Repeated entry---.+|Illegal, .+)$""",
        RegexOption.MULTILINE
    )

    /**
     * The bibliography failure in a latexmk run, or null when the bibliography step ran cleanly or
     * never ran. [output] is latexmk's stdout and stderr together (latexmk splits its messages
     * between the two). [blg] is the bibliography log, which the caller passes only when this
     * run wrote it, so a stale log from an earlier run cannot be blamed.
     */
    fun diagnose(output: String, blg: String?): BibliographyBackendFailure? {
        val lipo = lipoFailure.find(output)
        val summary = output.substringAfter("Collected error summary", missingDelimiterValue = "")
        val summaryMatch = summaryLine.findAll(summary).firstOrNull()
        val tool = errorReturn.find(output)?.groupValues?.get(1)
            ?: summaryMatch?.groupValues?.get(1)
            ?: if (lipo != null) "biber" else return null

        if (tool == "biber" && lipo != null) {
            return BibliographyBackendFailure(tool, lipo.value, lipoSelfExtraction = true, arch = lipo.groupValues[1])
        }
        val ownError = if (tool == "biber") {
            (blg?.let { biberError.find(it) } ?: biberError.find(output))?.groupValues?.get(1)
        } else {
            blg?.let { bibtexError.find(it) }?.groupValues?.get(1)
        }
        val detail = ownError?.trim()
            ?: summaryLine.findAll(summary).firstOrNull { it.groupValues[1] == tool }?.groupValues?.get(2)?.trim()
        return BibliographyBackendFailure(tool, detail, lipoSelfExtraction = false)
    }
}
