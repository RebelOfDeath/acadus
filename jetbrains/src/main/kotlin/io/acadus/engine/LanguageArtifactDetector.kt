package io.acadus.engine

import io.acadus.model.ArtifactKind

/**
 * Finds the calls in an R, Julia, MATLAB/Octave or Stata script that write an output file, one line
 * at a time and without running or parsing the code. The same detector exists in TypeScript in the
 * VS Code core, and both run the same test cases.
 *
 * A call counts when its line (with the comment cut off) matches one of the calls in [CALLS] and one
 * of its top-level arguments is a string literal with an output extension. The first such literal
 * is the path, returned as written. A call whose arguments continue on the next line is read as far
 * as the line goes. Python is detected from its PSI instead, see [PythonSupport].
 */
object LanguageArtifactDetector {

    /** Extensions of image and PDF outputs: kind `figure`. */
    val FIGURE_EXTENSIONS: Set<String> = setOf("pdf", "png", "svg", "jpg", "jpeg", "eps")

    /** Extensions of data and text outputs: kind `value`. */
    val VALUE_EXTENSIONS: Set<String> = setOf("json", "csv", "tsv", "txt", "tex")

    /** The languages [detect] reads, without Python. */
    val SUPPORTED: Set<ScriptLanguage> =
        setOf(ScriptLanguage.R, ScriptLanguage.JULIA, ScriptLanguage.MATLAB, ScriptLanguage.OCTAVE, ScriptLanguage.STATA)

    private class Call(val names: List<String>, val writeMode: Boolean = false)

    private val CALLS: Map<ScriptLanguage, List<Call>> = run {
        val r = listOf(
            Call(listOf("ggsave", "pdf", "png", "svg", "write.csv", "write_csv", "write_json", "writeLines"))
        )
        val julia = listOf(
            Call(listOf("savefig", "save", "CSV.write", "JSON.print", "JSON3.write")),
            Call(listOf("open"), writeMode = true)
        )
        val matlab = listOf(
            Call(listOf("saveas", "exportgraphics", "print", "writetable", "writematrix")),
            Call(listOf("fopen"), writeMode = true)
        )
        mapOf(
            ScriptLanguage.R to r,
            ScriptLanguage.JULIA to julia,
            ScriptLanguage.MATLAB to matlab,
            ScriptLanguage.OCTAVE to matlab
        )
    }

    private val CALL_REGEXES: Map<ScriptLanguage, List<Pair<Call, Regex>>> = CALLS.mapValues { (language, calls) ->
        // Not preceded by a word character, so `my_save(` is no `save(`. A namespace prefix
        // (`readr::write_csv`, `Plots.savefig`) is fine. In R and MATLAB a preceding dot is also
        // refused, so `x.print(` and `my.write.csv(` do not count.
        val before = if (language == ScriptLanguage.JULIA) "(?<!\\w)" else "(?<![\\w.])"
        calls.map { call ->
            call to Regex(before + "(?:" + call.names.joinToString("|") { Regex.escape(it) } + ")\\s*\\(")
        }
    }

    // `graph export "p"`, `graph export p`, `export delimited using "p"`, `outsheet using "p"`,
    // `esttab using "p"`, `putexcel set "p"`. A path is quoted, or runs to the next space or comma.
    private const val STATA_PATH = "(?:\"([^\"]*)\"|([^\\s,\"]+))"
    private val STATA_COMMANDS: List<Regex> = listOf(
        "graph\\s+export", "export\\s+delimited\\s+using", "outsheet\\s+using", "esttab\\s+using", "putexcel\\s+set"
    ).map { Regex("(?<![\\w.])$it\\s+$STATA_PATH") }

    /** The kind of an output at [path] by its extension, or null when the extension is not an output. */
    fun kindOf(path: String): ArtifactKind? {
        if ('.' !in path.substringAfterLast('/')) return null
        return when (path.substringAfterLast('.').lowercase()) {
            in FIGURE_EXTENSIONS -> ArtifactKind.FIGURE
            in VALUE_EXTENSIONS -> ArtifactKind.VALUE
            else -> null
        }
    }

    /** The id suggested for an output at [path]: the file name stem (`fig_` in front for a figure), with anything but letters, digits and underscores made an underscore. */
    fun suggestedId(kind: ArtifactKind, path: String): String {
        val stem = path.substringAfterLast('/').substringAfterLast('\\').substringBeforeLast('.')
            .replace(Regex("[^A-Za-z0-9_]"), "_")
        return if (kind == ArtifactKind.FIGURE) "fig_$stem" else stem
    }

    /** The output-writing calls in [text], a script of [language], in order of appearance. Empty for Python, which has its own detector. */
    fun detect(language: ScriptLanguage, text: String): List<ArtifactCandidate> {
        if (language !in SUPPORTED) return emptyList()
        val found = mutableListOf<ArtifactCandidate>()
        for ((index, rawLine) in text.lineSequence().withIndex()) {
            val line = stripComment(rawLine, language)
            if (line.isBlank()) continue
            val paths = if (language == ScriptLanguage.STATA) stataPaths(line) else callPaths(language, line)
            for (path in paths) {
                val kind = kindOf(path) ?: continue
                found.add(ArtifactCandidate(kind, path, suggestedId(kind, path), index + 1))
            }
        }
        return found
    }

    // --- Stata ---

    private fun stataPaths(line: String): List<String> =
        STATA_COMMANDS.flatMap { regex ->
            regex.findAll(line).map { it.groupValues[1].ifEmpty { it.groupValues[2] } }.toList()
        }

    // --- R, Julia, MATLAB, Octave ---

    private fun callPaths(language: ScriptLanguage, line: String): List<String> {
        val hits = mutableListOf<Pair<Int, String>>()
        for ((call, regex) in CALL_REGEXES[language].orEmpty()) {
            for (match in regex.findAll(line)) {
                val args = splitArguments(line, match.range.last + 1, language)
                val literals = args.mapNotNull { stringLiteral(it) }
                if (call.writeMode && "w" !in literals) continue
                val path = literals.firstOrNull { kindOf(it) != null } ?: continue
                hits.add(match.range.first to path)
            }
        }
        return hits.sortedBy { it.first }.map { it.second }
    }

    /** The text of [arg] when it is one string literal, with or without a leading `name =`. */
    private fun stringLiteral(arg: String): String? {
        val value = arg.trim().replace(Regex("^[A-Za-z_.][\\w.]*\\s*=(?!=)\\s*"), "")
        if (value.length < 2) return null
        val quote = value[0]
        if ((quote != '"' && quote != '\'') || value.last() != quote) return null
        val inner = value.substring(1, value.length - 1)
        return inner.takeIf { quote !in it }
    }

    /**
     * The top-level arguments of the call whose `(` is just before [start], up to the matching `)` or the
     * end of the line. Commas split them, and a semicolon too in Julia (`f("p"; keyword = 1)`).
     */
    private fun splitArguments(line: String, start: Int, language: ScriptLanguage): List<String> {
        val args = mutableListOf<String>()
        val current = StringBuilder()
        var depth = 0
        var i = start
        while (i < line.length) {
            val c = line[i]
            when {
                isQuote(line, i, language) -> {
                    val end = stringEnd(line, i, language)
                    current.append(line, i, end)
                    i = end
                    continue
                }
                c == '(' || c == '[' || c == '{' -> { depth++; current.append(c) }
                c == ')' || c == ']' || c == '}' -> {
                    if (depth == 0) { args.add(current.toString()); return args }
                    depth--
                    current.append(c)
                }
                (c == ',' || (c == ';' && language == ScriptLanguage.JULIA)) && depth == 0 -> {
                    args.add(current.toString())
                    current.setLength(0)
                }
                else -> current.append(c)
            }
            i++
        }
        if (current.isNotBlank()) args.add(current.toString())
        return args
    }

    // --- Strings and comments ---

    /** Whether the quote character at [i] opens a string. A `'` after a name, bracket or dot is the transpose of MATLAB, Octave and Julia. */
    private fun isQuote(line: String, i: Int, language: ScriptLanguage): Boolean {
        return when (line[i]) {
            '"' -> true
            '\'' -> when (language) {
                ScriptLanguage.STATA -> false
                ScriptLanguage.R -> true
                else -> {
                    var j = i - 1
                    while (j >= 0 && line[j].isWhitespace()) j--
                    j < 0 || !(line[j].isLetterOrDigit() || line[j] in "_)]}'.")
                }
            }
            else -> false
        }
    }

    /** The index just past the string that opens at [open]; the line's end when it does not close. */
    private fun stringEnd(line: String, open: Int, language: ScriptLanguage): Int {
        val quote = line[open]
        var i = open + 1
        while (i < line.length) {
            val c = line[i]
            if (c == '\\' && language != ScriptLanguage.MATLAB && language != ScriptLanguage.OCTAVE && language != ScriptLanguage.STATA) {
                i += 2
                continue
            }
            if (c == quote) {
                // A doubled quote inside a MATLAB or Octave string is one quote character.
                if ((language == ScriptLanguage.MATLAB || language == ScriptLanguage.OCTAVE) && i + 1 < line.length && line[i + 1] == quote) {
                    i += 2
                    continue
                }
                return i + 1
            }
            i++
        }
        return line.length
    }

    /** [line] without its comment: `#` in R and Julia, `%` in MATLAB and Octave, a leading `*` and `//` in Stata. */
    fun stripComment(line: String, language: ScriptLanguage): String {
        if (language == ScriptLanguage.STATA && line.trimStart().startsWith("*")) return ""
        var i = 0
        while (i < line.length) {
            if (isQuote(line, i, language)) {
                i = stringEnd(line, i, language)
                continue
            }
            val comment = when (language) {
                ScriptLanguage.R, ScriptLanguage.JULIA -> line[i] == '#'
                ScriptLanguage.MATLAB, ScriptLanguage.OCTAVE -> line[i] == '%'
                ScriptLanguage.STATA -> line.startsWith("//", i)
                else -> false
            }
            if (comment) return line.substring(0, i)
            i++
        }
        return line
    }
}
