package io.acadus.engine

import io.acadus.model.ArtifactKind

/**
 * Finds the calls in an R, Julia, MATLAB/Octave or Stata script that write a figure or a value file,
 * one line at a time. Nothing is run or parsed beyond the line: a call that continues on the next
 * line is read as far as the line goes, and a path that is not a single string literal (`paste0(...)`,
 * a variable, a Stata macro) is not detected.
 *
 * The table of calls is in the language spec. The same rules are in TypeScript in the VS Code core
 * (`languages/LineArtifactDetector.ts`), and both run the same test cases
 * (`src/test/testData/language-detection/cases.json`). Python is detected from its PSI instead, see
 * [PythonSupport].
 */
object LanguageArtifactDetector {

    /** Extensions of image and PDF outputs: kind `figure`. */
    val FIGURE_EXTENSIONS: Set<String> = setOf("pdf", "png", "svg", "jpg", "jpeg", "eps")

    /** Extensions of data and text outputs: kind `value`. */
    val VALUE_EXTENSIONS: Set<String> = setOf("json", "csv", "tsv", "txt", "tex")

    /** The languages [detect] reads, without Python. */
    val SUPPORTED: Set<ScriptLanguage> =
        setOf(ScriptLanguage.R, ScriptLanguage.JULIA, ScriptLanguage.MATLAB, ScriptLanguage.OCTAVE, ScriptLanguage.STATA)

    /** MATLAB and Octave read alike. */
    private enum class Flavor { R, JULIA, MATLAB, STATA }

    private fun flavorOf(language: ScriptLanguage): Flavor? = when (language) {
        ScriptLanguage.R -> Flavor.R
        ScriptLanguage.JULIA -> Flavor.JULIA
        ScriptLanguage.MATLAB, ScriptLanguage.OCTAVE -> Flavor.MATLAB
        ScriptLanguage.STATA -> Flavor.STATA
        ScriptLanguage.PYTHON -> null
    }

    /** The kind of an output at [path] by its extension, or null when the extension is not an output. */
    fun kindOf(path: String): ArtifactKind? {
        val name = path.substringAfterLast('/')
        val dot = name.lastIndexOf('.')
        if (dot < 0) return null
        return when (name.substring(dot + 1).lowercase()) {
            in FIGURE_EXTENSIONS -> ArtifactKind.FIGURE
            in VALUE_EXTENSIONS -> ArtifactKind.VALUE
            else -> null
        }
    }

    private fun candidateOf(path: String, line: Int): ArtifactCandidate? {
        val kind = kindOf(path) ?: return null
        val name = path.substringAfterLast('/')
        val stem = name.substring(0, name.lastIndexOf('.'))
        return ArtifactCandidate(kind, path, if (kind == ArtifactKind.FIGURE) "fig_$stem" else stem, line)
    }

    /** Every artifact-writing call in [text], a script of [language], in document order. Empty for Python. */
    fun detect(language: ScriptLanguage, text: String): List<ArtifactCandidate> {
        val flavor = flavorOf(language) ?: return emptyList()
        val out = mutableListOf<ArtifactCandidate>()
        for ((index, line) in text.split(LINE_BREAK).withIndex()) {
            val code = stripComment(line, flavor)
            if (code.isBlank()) continue
            if (flavor == Flavor.STATA) detectStata(code, index + 1, out) else detectCalls(code, index + 1, RULES.getValue(flavor), flavor, out)
        }
        return out
    }

    private val LINE_BREAK = Regex("\r\n|\r|\n")

    // --- Comments ---

    /** Whether a `'` at [index] starts a MATLAB string (else it is the transpose operator). */
    private fun matlabQuoteStartsString(code: String, index: Int): Boolean {
        var at = index - 1
        while (at >= 0 && (code[at] == ' ' || code[at] == '\t')) at--
        if (at < 0) return true
        return code[at] !in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_)]}.'"
    }

    /**
     * [line] without its comment. Strings are kept as written, and a comment marker inside a string
     * does not start a comment. `#` for R and Julia, `%` for MATLAB and Octave, and for Stata a line
     * that starts with `*` and `//` anywhere outside a string.
     */
    fun stripComment(line: String, language: ScriptLanguage): String =
        flavorOf(language)?.let { stripComment(line, it) } ?: line

    private fun stripComment(line: String, flavor: Flavor): String {
        if (flavor == Flavor.STATA && line.trimStart().startsWith("*")) return ""
        var quote: Char? = null
        var i = 0
        while (i < line.length) {
            val ch = line[i]
            if (quote != null) {
                if (flavor == Flavor.MATLAB && quote == '\'') {
                    if (ch == '\'') {
                        if (i + 1 < line.length && line[i + 1] == '\'') i++ else quote = null
                    }
                } else if (ch == '\\' && flavor != Flavor.STATA && flavor != Flavor.MATLAB) {
                    i++
                } else if (ch == quote) {
                    quote = null
                }
                i++
                continue
            }
            if (ch == '"') {
                quote = '"'
            } else if (ch == '\'' && flavor != Flavor.STATA) {
                if (flavor != Flavor.MATLAB || matlabQuoteStartsString(line, i)) quote = '\''
            } else if (flavor == Flavor.STATA) {
                if (ch == '/' && i + 1 < line.length && line[i + 1] == '/') return line.substring(0, i)
            } else if (if (flavor == Flavor.MATLAB) ch == '%' else ch == '#') {
                return line.substring(0, i)
            }
            i++
        }
        return line
    }

    // --- Calls with arguments (R, Julia, MATLAB, Octave) ---

    private class Argument(val text: String)

    /** The top-level arguments of the call whose `(` is just before [from], as far as the line goes. */
    private fun argumentsFrom(code: String, from: Int, flavor: Flavor): List<Argument> {
        val matlab = flavor == Flavor.MATLAB
        val args = mutableListOf<Argument>()
        var depth = 0
        var quote: Char? = null
        var begin = from
        fun push(end: Int) {
            args.add(Argument(code.substring(begin, end).trim()))
        }
        fun finish(): List<Argument> = args.filter { it.text.isNotEmpty() || args.size > 1 }
        var i = from
        while (i < code.length) {
            val ch = code[i]
            if (quote != null) {
                if (ch == '\\' && !matlab) i++ else if (ch == quote) quote = null
                i++
                continue
            }
            if (ch == '"' || (ch == '\'' && (!matlab || matlabQuoteStartsString(code, i)))) {
                quote = ch
            } else if (ch == '(' || ch == '[' || ch == '{') {
                depth++
            } else if (ch == ')' || ch == ']' || ch == '}') {
                if (depth == 0) {
                    push(i)
                    return finish()
                }
                depth--
            } else if (ch == ',' && depth == 0) {
                push(i)
                begin = i + 1
            }
            i++
        }
        push(code.length)
        return finish()
    }

    private val LITERAL = Regex("^(?:\"((?:[^\"\\\\]|\\\\.)*)\"|'((?:[^'\\\\]|\\\\.)*)')$")

    /** The text of an argument that is exactly one string literal, with `keyword =` allowed in front when given. */
    private fun literalOf(arg: Argument?, keyword: String?): String? {
        if (arg == null) return null
        val text = if (keyword == null) arg.text else arg.text.replace(Regex("^$keyword\\s*=\\s*(?=[\"'])"), "")
        val match = LITERAL.find(text) ?: return null
        return match.groups[1]?.value ?: match.groups[2]?.value ?: ""
    }

    private class CallRule(
        /** The callee, as a regular expression source. */
        val names: String,
        /** Qualifier written in front of the callee that the rule accepts (`pkg::` in R). */
        val qualifier: String = "",
        /** Argument positions tried in order; the first that is a string literal is the path. */
        val slots: List<Int>,
        /** `keyword =` accepted in front of the literal in the first slot (`ggsave(filename = "p")`). */
        val keyword: String? = null,
        /** The literal the argument at `slot` must be (`open("p", "w")`). */
        val mode: Pair<Int, String>? = null
    ) {
        val pattern: Regex = Regex("(?<![A-Za-z0-9_.\$@])$qualifier(?:$names)\\s*\\(")
    }

    private const val R_QUALIFIER = "(?:[A-Za-z][A-Za-z0-9.]*::)?"

    private val RULES: Map<Flavor, List<CallRule>> = mapOf(
        Flavor.R to listOf(
            CallRule("ggsave", R_QUALIFIER, listOf(0), keyword = "filename"),
            CallRule("pdf|png|svg", R_QUALIFIER, listOf(0)),
            CallRule("write\\.csv|write_csv|write_json|writeLines", R_QUALIFIER, listOf(1))
        ),
        Flavor.JULIA to listOf(
            CallRule("savefig", slots = listOf(0, 1)),
            CallRule("save", slots = listOf(0)),
            CallRule("CSV\\.write|JSON\\.print|JSON3\\.write", slots = listOf(0)),
            CallRule("open", slots = listOf(0), mode = 1 to "w")
        ),
        Flavor.MATLAB to listOf(
            CallRule("saveas|exportgraphics|writetable|writematrix", slots = listOf(1)),
            CallRule("print", slots = listOf(0, 1)),
            CallRule("fopen", slots = listOf(0), mode = 1 to "w")
        )
    )

    private fun detectCalls(code: String, lineNumber: Int, rules: List<CallRule>, flavor: Flavor, out: MutableList<ArtifactCandidate>) {
        val found = mutableListOf<Pair<Int, ArtifactCandidate>>()
        for (rule in rules) {
            for (match in rule.pattern.findAll(code)) {
                val args = argumentsFrom(code, match.range.last + 1, flavor)
                if (rule.mode != null && literalOf(args.getOrNull(rule.mode.first), null) != rule.mode.second) continue
                for (slot in rule.slots) {
                    val arg = args.getOrNull(slot)
                    val path = literalOf(arg, if (slot == rule.slots[0]) rule.keyword else null) ?: continue
                    candidateOf(path, lineNumber)?.let { found.add(match.range.first to it) }
                    break
                }
            }
        }
        out.addAll(found.sortedBy { it.first }.map { it.second })
    }

    // --- Stata ---

    private const val STATA_USING = "(?:[^\"]*?\\s)?using\\s+\"([^\"]*)\""
    private val STATA_PATTERNS: List<Regex> = listOf(
        Regex("(?<![\\w])graph\\s+export\\s+(?:\"([^\"]*)\"|([^\\s,\"]+))"),
        Regex("(?<![\\w])export\\s+delimited\\s+$STATA_USING"),
        Regex("(?<![\\w])outsheet\\s+$STATA_USING"),
        Regex("(?<![\\w])esttab\\s+$STATA_USING"),
        Regex("(?<![\\w])putexcel\\s+set\\s+\"([^\"]*)\"")
    )

    private fun detectStata(code: String, lineNumber: Int, out: MutableList<ArtifactCandidate>) {
        val found = mutableListOf<Pair<Int, ArtifactCandidate>>()
        for (pattern in STATA_PATTERNS) {
            for (match in pattern.findAll(code)) {
                val path = match.groups[1]?.value ?: match.groups.getOrNull(2)?.value ?: continue
                // A macro (`$out`, `dir') is expanded when the do file runs, so the path is not a literal.
                if (path.any { it == '$' || it == '`' }) continue
                candidateOf(path, lineNumber)?.let { found.add(match.range.first to it) }
            }
        }
        out.addAll(found.sortedBy { it.first }.map { it.second })
    }

    private fun MatchGroupCollection.getOrNull(index: Int): MatchGroup? = if (index < size) this[index] else null
}
