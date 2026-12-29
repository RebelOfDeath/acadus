package io.acadus.engine.tikz

/**
 * Reading TeX source without running it: comments, groups, definitions and the pictures of a document. A port
 * of `vscode/packages/core/src/tikz/tex.ts`. The picture rules are those of the diagram engine, so that a
 * picture found here has the same index as the one the engine draws. Offsets are UTF-16 units.
 */
object TikzTex {

    data class Picture(
        /** Place in the document, from 0. */
        val index: Int,
        /** Offset of `\begin`. */
        val from: Int,
        /** Offset after `\end{...}`. */
        val to: Int,
        /** Line of `\begin` and of `\end`, from 1. */
        val startLine: Int,
        val endLine: Int,
    )

    data class Definition(val from: Int, val to: Int, val command: String, val text: String)

    data class Span(val from: Int, val to: Int)

    private val PICTURE_ENVIRONMENTS = setOf("tikzpicture", "tikzpicture*", "tikzlayer")
    private val VERBATIM_ENVIRONMENTS = setOf("verbatim", "verbatim*", "Verbatim", "lstlisting", "minted", "comment")

    /** Required arguments of the commands that define styles, colors, macros or load libraries. */
    private val DEFINING: Map<String, Int> = mapOf(
        "\\newcommand" to 2, "\\renewcommand" to 2, "\\providecommand" to 2, "\\DeclareRobustCommand" to 2,
        "\\DeclareMathOperator" to 2, "\\NewDocumentCommand" to 3, "\\DeclareDocumentCommand" to 3,
        "\\newenvironment" to 3, "\\definecolor" to 3, "\\providecolor" to 3, "\\colorlet" to 2,
        "\\tikzset" to 1, "\\tikzstyle" to 1, "\\pgfplotsset" to 1, "\\usetikzlibrary" to 1,
        "\\usepgflibrary" to 1, "\\usepgfplotslibrary" to 1, "\\pgfdeclarelayer" to 1, "\\pgfsetlayers" to 1,
        "\\newlength" to 1, "\\setlength" to 2, "\\def" to 0, "\\edef" to 0, "\\gdef" to 0,
    )

    private fun isCommandLetter(c: Char) = c in 'A'..'Z' || c in 'a'..'z' || c == '@'

    /** The offset after the control sequence at [at] (`\` plus letters, or one other character). */
    private fun controlEnd(source: String, at: Int): Int {
        var end = at + 1
        while (end < source.length && isCommandLetter(source[end])) end++
        return if (end == at + 1) minOf(source.length, at + 2) else end
    }

    /** The source with every comment removed. Line breaks stay, so line numbers do not move. */
    fun stripComments(source: String): String {
        val out = StringBuilder()
        var kept = 0
        var at = 0
        while (at < source.length) {
            val c = source[at]
            if (c == '\\') {
                at++
            } else if (c == '%') {
                out.append(source, kept, at)
                val end = source.indexOf('\n', at)
                kept = if (end < 0) source.length else end
                at = kept - 1
            }
            at++
        }
        out.append(source, kept, source.length)
        return out.toString()
    }

    internal class Command(val from: Int, val to: Int, val name: String)

    /**
     * Every control sequence outside comments and verbatim text, in order. [visit] returns an offset to jump
     * to, or null to go on after the command; returning -1 stops the walk.
     */
    internal fun commands(source: String, visit: (Command) -> Int?) {
        var at = 0
        while (at < source.length) {
            val c = source[at]
            if (c == '%') {
                val end = source.indexOf('\n', at)
                at = if (end < 0) source.length else end + 1
                continue
            }
            if (c != '\\') {
                at++
                continue
            }
            val to = controlEnd(source, at)
            val name = source.substring(at, to)
            var next = to
            if (name == "\\verb") {
                val open = if (source.getOrNull(to) == '*') to + 1 else to
                val delimiter = source.getOrNull(open)
                val close = if (delimiter == null) -1 else source.indexOf(delimiter, open + 1)
                next = if (close < 0) source.length else close + 1
            } else {
                val jump = visit(Command(at, to, name))
                if (jump != null) {
                    if (jump < 0) return
                    next = jump
                }
            }
            at = next
        }
    }

    private val ENVIRONMENT = Regex("""\s*\{\s*([A-Za-z*]+)\s*\}""")

    /** The environment name of `\begin` or `\end` at [command], and the offset after its brace. */
    internal fun environment(source: String, command: Command): Pair<String, Int>? {
        val window = source.substring(command.to, minOf(source.length, command.to + 80))
        val match = ENVIRONMENT.matchAt(window, 0) ?: return null
        return match.groupValues[1] to command.to + match.value.length
    }

    internal fun isVerbatim(name: String) = name in VERBATIM_ENVIRONMENTS

    /** Where the text of the verbatim environment that [begin] opens ends. */
    internal fun verbatimEnd(source: String, begin: Pair<String, Int>): Int {
        val end = source.indexOf("\\end{${begin.first}}", begin.second)
        return if (end < 0) source.length else end
    }

    private fun lineOf(source: String, offset: Int): Int {
        var line = 1
        var at = source.indexOf('\n')
        while (at >= 0 && at < offset) {
            line++
            at = source.indexOf('\n', at + 1)
        }
        return line
    }

    private val PARAMETER = Regex("""(^|[^\\#])#[0-9]""")

    /** The `tikzpicture` environments of a document, outermost only. */
    fun findPictures(source: String): List<Picture> {
        val found = mutableListOf<Picture>()
        var definitions: List<Definition>? = null
        var beginFrom = -1
        var beginName = ""
        commands(source) { token ->
            var jump: Int? = null
            if (token.name == "\\begin" || token.name == "\\end") {
                val env = environment(source, token)
                if (env != null && token.name == "\\begin" && isVerbatim(env.first)) {
                    jump = verbatimEnd(source, env)
                } else if (env != null && env.first in PICTURE_ENVIRONMENTS) {
                    if (token.name == "\\begin") {
                        if (beginFrom < 0) {
                            beginFrom = token.from
                            beginName = env.first
                        }
                    } else if (beginFrom >= 0 && beginName == env.first) {
                        val from = beginFrom
                        beginFrom = -1
                        // A picture with `#1` inside a macro body is a template and not a picture of the document.
                        var template = false
                        if (PARAMETER.containsMatchIn(stripComments(source.substring(from, token.from)))) {
                            val all = definitions ?: collectDefinitions(source).also { definitions = it }
                            template = all.any { it.from < from && from < it.to }
                        }
                        if (!template) {
                            found.add(Picture(found.size, from, env.second, lineOf(source, from), lineOf(source, token.from)))
                        }
                    }
                }
            }
            jump
        }
        return found
    }

    /** The offset after the group opening at [at] (`{` or `[`), or null when it never closes. */
    fun groupEnd(source: String, at: Int): Int? {
        val open = source.getOrNull(at)
        var depth = 0
        var braces = 0
        var i = at
        while (i < source.length) {
            val c = source[i]
            if (c == '\\') {
                i++
            } else if (c == '%') {
                val end = source.indexOf('\n', i)
                i = if (end < 0) source.length else end
            } else if (open == '{') {
                if (c == '{') depth++
                else if (c == '}' && --depth == 0) return i + 1
            } else {
                // A `]` inside braces does not end the option list.
                if (c == '{') braces++
                else if (c == '}') braces--
                else if (braces == 0 && c == '[') depth++
                else if (braces == 0 && c == ']' && --depth == 0) return i + 1
            }
            i++
        }
        return null
    }

    private fun skipSpace(source: String, start: Int): Int {
        var at = start
        while (true) {
            while (at < source.length && source[at].isWhitespace()) at++
            if (source.getOrNull(at) != '%') return at
            val end = source.indexOf('\n', at)
            at = if (end < 0) source.length else end + 1
        }
    }

    private val TIKZSTYLE = Regex("""\s*(\{[^{}]*\}|[^=+\[{}\n]+)\s*\+?=\s*""")

    /** The offset after one definition whose command ends at [start]. */
    private fun definitionEnd(source: String, name: String, start: Int): Int? {
        var at = start
        if (source.getOrNull(at) == '*') at++
        if (name.endsWith("def")) {
            val open = source.indexOf('{', at)
            return if (open < 0) null else groupEnd(source, open)
        }
        if (name == "\\tikzstyle") {
            val match = TIKZSTYLE.matchAt(source, at) ?: return null
            val open = at + match.value.length
            return if (source.getOrNull(open) == '[') groupEnd(source, open) else null
        }
        var required = DEFINING.getValue(name)
        var end = at
        while (required > 0) {
            val next = skipSpace(source, end)
            val c = source.getOrNull(next)
            when (c) {
                '{', '[' -> {
                    end = groupEnd(source, next) ?: return null
                    if (c == '{') required--
                }
                // `\newcommand\name`, `\newlength\name`, `\setlength\name{...}`.
                '\\' -> {
                    end = controlEnd(source, next)
                    required--
                }
                else -> return null
            }
        }
        return end
    }

    /**
     * The definitions of [source] that are not inside another group: macros, colors, styles, lengths, layers
     * and library loads. Definitions inside the spans of [skip] (other pictures) stay local to them.
     */
    fun collectDefinitions(source: String, skip: List<Span> = emptyList()): List<Definition> {
        val found = mutableListOf<Definition>()
        var depth = 0
        var counted = 0
        fun braces(to: Int) {
            var i = counted
            while (i < to) {
                val c = source[i]
                if (c == '\\') {
                    i++
                } else if (c == '%') {
                    val end = source.indexOf('\n', i)
                    i = if (end < 0) to else end
                } else if (c == '{') {
                    depth++
                } else if (c == '}') {
                    depth = maxOf(0, depth - 1)
                }
                i++
            }
            counted = to
        }
        commands(source) { token ->
            var jump: Int? = null
            val inside = skip.firstOrNull { token.from >= it.from && token.from < it.to }
            if (inside != null) {
                braces(token.from)
                counted = inside.to
                jump = inside.to
            } else if (token.name in DEFINING) {
                braces(token.from)
                val end = if (depth == 0) definitionEnd(source, token.name, token.to) else null
                if (end != null) {
                    found.add(Definition(token.from, end, token.name, source.substring(token.from, end)))
                    counted = end
                    jump = end
                }
            }
            jump
        }
        return found
    }

    /** Offset of the first uncommented `\begin{document}`, or -1. */
    fun documentStart(source: String): Int {
        var start = -1
        commands(source) { token ->
            if (token.name == "\\begin" && environment(source, token)?.first == "document") {
                start = token.from
                -1
            } else {
                null
            }
        }
        return start
    }

    /** Whether the source brings its own preamble. */
    fun hasOwnPreamble(source: String): Boolean =
        stripComments(source).contains("\\documentclass") && documentStart(source) >= 0

    /**
     * [source] with everything outside [keep] turned into comment lines, so that a line of the result is the
     * same line of the document and an error TeX reports there needs no translation.
     */
    fun keepLines(source: String, keep: List<Span>): String {
        val spans = keep.sortedBy { it.from }
        var offset = 0
        return source.split('\n').joinToString("\n") { line ->
            val end = offset + line.length
            val text = StringBuilder()
            for (span in spans) {
                if (span.to <= offset || span.from > end) continue
                val from = maxOf(span.from, offset)
                val to = minOf(span.to, end)
                if (to > from) text.append(source, from, to)
            }
            offset = end + 1
            if (text.isEmpty()) "%" else text.toString()
        }
    }

    private val GRAPHICS = Regex("""\\(?:includegraphics\*?|pgfimage)\s*(?:<[^<>]*>\s*)?(?:\[[^\]]*\]\s*)*\{([^{}]*)\}""")

    /** The names `\includegraphics` and `\pgfimage` are given, as written, in order and without repeats. */
    fun graphicsNames(source: String): List<String> =
        GRAPHICS.findAll(stripComments(source)).map { it.groupValues[1].trim() }.filter { it.isNotEmpty() }.distinct().toList()

    private val GRAPHICSPATH = Regex("""\\graphicspath\s*(?=\{)""")
    private val BRACED = Regex("""\{([^{}]*)\}""")

    /** The folders of `\graphicspath{{a/}{b/}}`, the last declaration winning. Each ends in `/`. */
    fun graphicsPaths(source: String): List<String> {
        val text = stripComments(source)
        var folders = emptyList<String>()
        for (match in GRAPHICSPATH.findAll(text)) {
            val open = match.range.last + 1
            val end = groupEnd(text, open) ?: continue
            folders = BRACED.findAll(text.substring(open + 1, end - 1))
                .map { it.groupValues[1].trim() }
                .filter { it.isNotEmpty() }
                .map { if (it.endsWith("/")) it else "$it/" }
                .toList()
        }
        return folders
    }

    // ---- The preamble, for adding libraries (`vscode/packages/extension/src/tikz/libraries.ts`).

    /** A name `\usetikzlibrary` can take. Anything else from a page is refused. */
    val LIBRARY_NAME = Regex("""[A-Za-z][A-Za-z0-9._-]*""")

    private val USE_LIBRARY = Regex("""\\usetikzlibrary\s*\{([^}]*)\}""")

    /** The libraries of [names] that [preamble] does not load yet. */
    fun missingLibraries(preamble: String, names: List<String>): List<String> {
        val loaded = USE_LIBRARY.findAll(stripComments(preamble)).flatMap { it.groupValues[1].split(',') }.map { it.trim() }.toSet()
        return names.distinct().filter { it !in loaded }
    }

    data class Insertion(val offset: Int, val text: String)

    /** Where [line] goes: before `\begin{document}`, else before the first picture, else at the start. */
    fun preambleInsertion(source: String, line: String): Insertion {
        var at = documentStart(source)
        if (at < 0) at = maxOf(0, source.indexOf("\\begin{tikzpicture}"))
        val offset = if (at == 0) 0 else source.lastIndexOf('\n', at - 1) + 1
        return Insertion(offset, "$line\n")
    }

    private val LOADS_TIKZ = Regex(
        """\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{[^}]*\b(tikz|pgfplots)\b|\\documentclass\s*\[[^\]]*\btikz\b[^\]]*\]\s*\{standalone\}""",
    )

    fun loadsTikz(preamble: String): Boolean = LOADS_TIKZ.containsMatchIn(stripComments(preamble))

    /** The picture that holds [offset], else the next one, else the last. */
    fun pictureAt(pictures: List<Picture>, offset: Int): Int {
        val found = pictures.indexOfFirst { offset <= it.to }
        return if (found < 0) maxOf(0, pictures.size - 1) else found
    }
}
