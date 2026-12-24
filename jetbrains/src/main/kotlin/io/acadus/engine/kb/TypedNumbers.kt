package io.acadus.engine.kb

/**
 * Numbers typed into one `.tex` file, compared with the values the project tracks. It only reads. A number
 * that equals a tracked value is reported when it is precise enough that the match is no accident. Decimal
 * numbers of a table that match nothing are counted, one entry for each table. TypeScript: `kb/typedNumbers.ts`.
 */
object TypedNumbers {

    /** [number] as typed, with `%` when it is a percentage; [ids] are the artifacts whose value it equals. */
    data class Typed(val line: Int, val number: String, val ids: List<String>)

    /** [line] is where the table starts, [first] the first few of its [count] untracked numbers. */
    data class Table(val line: Int, val count: Int, val first: List<String>)

    data class Result(val typed: List<Typed>, val tables: List<Table>)

    /** How many numbers of a table are named. */
    private const val NAMED = 3

    private val VERBATIM = Regex("^(verbatim\\*?|Verbatim|lstlisting|minted|comment)$")

    /** Environments whose numbers are layout, drawing coordinates, definitions or references. */
    private val SKIPPED = Regex(
        "^(tikzpicture|axis|pgfpicture|picture|equation\\*?|align\\*?|gather\\*?|multline\\*?|eqnarray\\*?|" +
            "displaymath|alignat\\*?|flalign\\*?|thebibliography|algorithm|algorithmic)$"
    )
    private val TABLE = Regex("^(tabular\\*?|tabularx|longtable|array)$")

    /** Commands whose first arguments hold no number of the paper, with how many `{...}` they take. */
    private val ARGUMENTS = mapOf(
        "label" to 1, "url" to 1, "href" to 1, "input" to 1, "include" to 1, "includegraphics" to 1,
        "bibliography" to 1, "usepackage" to 1, "acadusvalue" to 1, "vspace" to 1, "hspace" to 1,
        "setlength" to 2, "addtolength" to 2, "setcounter" to 2, "scalebox" to 1, "resizebox" to 2, "rule" to 2,
        "definecolor" to 3, "color" to 1, "textcolor" to 1, "cellcolor" to 1, "rowcolor" to 1, "multirow" to 2,
        "multicolumn" to 2, "linespread" to 1, "fontsize" to 2, "pgfmathsetmacro" to 2
    )

    /** Arguments that a `\begin{...}` takes, all of them sizes or column types. */
    private val BEGIN_ARGUMENTS = mapOf(
        "tabular" to 1, "tabular*" to 2, "tabularx" to 2, "longtable" to 1, "array" to 1, "minipage" to 1,
        "subfigure" to 1, "subtable" to 1, "wrapfigure" to 2, "wraptable" to 2, "column" to 1
    )

    private val COMMENT = Regex("""(^|[^\\])((?:\\\\)*)%.*$""")
    private val VERB = Regex("""\\verb\*?([^A-Za-z*\s]).*?\1""")
    private val COMMAND = Regex("""\\(begin\{([A-Za-z*]+)\}|([A-Za-z]+)\*?)""")
    private val REFERENCE = Regex("ref$|^cite|cite[tp]?$")
    private val PLAIN = Regex("""^(-?\d+(?:\.\d+)?)(%?)$""")
    private val DECIMAL = Regex("""-?\d+\.\d+""")
    private val ENVIRONMENT = Regex("""\\(begin|end)\{([A-Za-z*]+)\}""")
    private val END = Regex("""\\end\{([A-Za-z*]+)\}""")
    private val CHECKLIST = Regex("""\\(?:section|chapter)\*?\{[^}]*Checklist""")
    private val DEFINITION = Regex("""\\(?:(?:re)?newcommand|def|DeclareMathOperator)\b""")
    private val DISPLAY = Regex("""\\\[.*?(\\]|$)|^.*?\\]""")
    private val DOUBLE_DOLLAR = Regex("""\$\$.*?\$\$""")
    private val NAME_BEFORE = Regex("""[A-Za-z_.]$|\d[,-]$|[A-Za-z]-$""")
    private val MORE_DIGITS = Regex("""^\.\d""")
    private val NAMED_BEFORE = Regex(
        """\b(version|Version|release|Python|PyTorch|TensorFlow|CUDA|NumPy|Section|Sec\.|Table|Figure|Fig\.|Chapter|Appendix|Equation|Eq\.)[\s~]*$"""
    )
    private val SIZE_AFTER = Regex(
        """^(pt|cm|mm|in|em|ex|bp|pc|px)\b|^\s+(pt|cm|mm)\b|^\s*\\(textwidth|linewidth|columnwidth|textheight|paperwidth|paperheight|baselineskip|hsize)\b"""
    )
    private val BOUND_BEFORE = Regex("""(=|<|>|\\leq?|\\geq?|\\in|\\sim|\\gets|\\leftarrow)\s*(\\?[\[({]\s*)*-?$""")
    private val DOLLAR = Regex("""(?<!\\)\$""")
    private val INLINE = Regex("""\\\((?!.*\\\))""")
    private val PERCENT_AFTER = Regex("""^\s*(\\[,;]\s*)?\\%""")

    private data class Value(val id: String, val digits: String, val percent: Boolean)

    private class OpenTable(val line: Int) {
        var depth = 1
        val numbers = mutableListOf<String>()
    }

    private fun uncommented(line: String) = COMMENT.replace(line, "$1$2")

    /** The index after the group that opens at [at], or [at] when none does. */
    private fun skipGroup(text: String, at: Int, open: Char, close: Char): Int {
        var i = at
        while (text.getOrNull(i) == ' ') i++
        if (text.getOrNull(i) != open) return at
        var depth = 0
        while (i < text.length) {
            if (text.getOrNull(i - 1) != '\\') {
                if (text[i] == open) depth++
                else if (text[i] == close && --depth == 0) return i + 1
            }
            i++
        }
        return text.length
    }

    /** The line with the arguments that hold sizes, keys and references taken out. */
    private fun withoutArguments(line: String): String {
        val result = StringBuilder()
        var done = 0
        var match = COMMAND.find(line)
        while (match != null) {
            val environment = match.groups[2]?.value
            val name = match.groups[3]?.value.orEmpty()
            val count = when {
                environment != null -> BEGIN_ARGUMENTS[environment]
                REFERENCE.containsMatchIn(name) -> 1
                else -> ARGUMENTS[name]
            }
            var from = match.range.last + 1
            if (count != null) {
                var end = from
                for (taken in 0 until count) {
                    val options = skipGroup(line, skipGroup(line, end, '[', ']'), '(', ')')
                    val next = skipGroup(line, options, '{', '}')
                    if (next == options) break
                    end = next
                }
                end = skipGroup(line, end, '[', ']')
                result.append(line, done, match.range.first).append(' ')
                done = end
                from = end
            }
            match = if (from > line.length) null else COMMAND.find(line, from)
        }
        return result.append(line.substring(done)).toString()
    }

    /** A displayed value that is a plain number, possibly a percentage. */
    private fun numberOf(id: String, shown: String): Value? {
        val text = shown.replace("\\%", "%").replace("\\,", "").filterNot { it == '$' || it.isWhitespace() || it == '{' || it == '}' }
        val match = PLAIN.find(text) ?: return null
        return Value(id, match.groupValues[1], match.groupValues[2] == "%")
    }

    /** Whether a number is precise enough that equalling a tracked value is no accident. */
    private fun precise(digits: String, percent: Boolean): Boolean {
        val whole = digits.removePrefix("-").substringBefore('.')
        val decimals = digits.substringAfter('.', "")
        if (percent) return decimals.isNotEmpty()
        return (if (whole == "0") decimals.trimStart('0') else decimals).length >= 2
    }

    /** Whether the text before and after a number shows that it is no result. */
    private fun excluded(before: String, after: String, math: Boolean): Boolean =
        // Part of a name, a version, a date or a longer number; a size; a definition or a bound in math.
        NAME_BEFORE.containsMatchIn(before) || MORE_DIGITS.containsMatchIn(after) || NAMED_BEFORE.containsMatchIn(before) ||
            SIZE_AFTER.containsMatchIn(after) || math && BOUND_BEFORE.containsMatchIn(before)

    /** [values] are pairs of artifact id and displayed value. */
    fun scan(text: String, values: List<Pair<String, String>>): Result {
        val tracked = values.mapNotNull { numberOf(it.first, it.second) }
        val typed = mutableListOf<Typed>()
        val tables = mutableListOf<Table>()
        val lines = text.split('\n')
        val seen = mutableSetOf<String>()
        var preamble = lines.any { "\\begin{document}" in uncommented(it) }
        var verbatim: String? = null
        val skipped = mutableListOf<String>()
        var display = false
        var conditional = false
        var table: OpenTable? = null

        for ((index, raw) in lines.withIndex()) {
            if (verbatim != null) {
                if ("\\end{$verbatim}" in raw) verbatim = null
                continue
            }
            var line = VERB.replace(uncommented(raw), " ")
            if (conditional) {
                conditional = "\\fi" !in line
                continue
            }
            if ("\\iffalse" in line) {
                conditional = "\\fi" !in line
                continue
            }
            if (preamble) {
                preamble = "\\begin{document}" !in line
                continue
            }
            if ("\\end{document}" in line) break
            // The checklist of a venue is not part of the paper's results.
            if (CHECKLIST.containsMatchIn(line)) break
            if (DEFINITION.containsMatchIn(line)) continue
            for (match in ENVIRONMENT.findAll(line)) {
                val (kind, name) = match.destructured
                if (kind == "begin" && VERBATIM.matches(name) && "\\end{$name}" !in line) {
                    verbatim = name
                } else if (SKIPPED.matches(name)) {
                    if (kind == "begin") skipped.add(name)
                    else skipped.lastIndexOf(name).takeIf { it >= 0 }?.let { skipped.removeAt(it) }
                } else if (TABLE.matches(name) && kind == "begin") {
                    table?.let { it.depth++ } ?: run { table = OpenTable(index + 1) }
                }
            }
            if (verbatim != null) continue
            if (display || "\\[" in line) {
                display = "\\]" !in line
                line = DISPLAY.replace(line, " ")
                if (display && "\\[" !in raw) line = ""
            }
            if (skipped.isEmpty()) {
                val body = DOUBLE_DOLLAR.replace(withoutArguments(line), " ")
                for (match in DECIMAL.findAll(body)) {
                    var digits = match.value
                    var start = match.range.first
                    var before = body.substring(0, start)
                    // `3--4` is a range, not a negative number.
                    if (digits.startsWith('-') && before.lastOrNull()?.let { it.isDigit() || it == '-' } == true) {
                        digits = digits.substring(1)
                        start += 1
                        before = body.substring(0, start)
                    }
                    val after = body.substring(start + digits.length)
                    val math = DOLLAR.findAll(before).count() % 2 == 1 || INLINE.containsMatchIn(before)
                    if (excluded(before, after, math)) continue
                    val percent = PERCENT_AFTER.containsMatchIn(after)
                    val shown = if (percent) "$digits%" else digits
                    val equal = tracked.filter { it.digits == digits }
                    if (equal.isEmpty()) {
                        table?.numbers?.add(shown)
                        continue
                    }
                    if (!precise(digits, percent || equal.any { it.percent })) continue
                    if (seen.add("$index $shown")) typed.add(Typed(index + 1, shown, equal.map { it.id }))
                }
            }
            for (match in END.findAll(line)) {
                val open = table ?: break
                if (!TABLE.matches(match.groupValues[1]) || --open.depth > 0) continue
                if (tracked.isNotEmpty() && open.numbers.isNotEmpty()) {
                    tables.add(Table(open.line, open.numbers.size, open.numbers.take(NAMED)))
                }
                table = null
            }
        }
        return Result(typed, tables)
    }
}
