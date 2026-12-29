package io.acadus.engine.slides

import io.acadus.engine.tikz.TikzTex

/**
 * The part of a preamble that decides how a deck looks: between two comments in decks made here, else the theme
 * commands themselves. Applying a template changes this part only. Port of `core/src/slides/themePart.ts`.
 */
object ThemePart {

    private const val BEGIN = "% acadus:theme begin"
    private const val END = "% acadus:theme end"

    /** Theme commands with their number of required arguments. */
    private val COMMANDS = mapOf(
        "usetheme" to 1, "usecolortheme" to 1, "usefonttheme" to 1, "useinnertheme" to 1, "useoutertheme" to 1,
        "setbeamercolor" to 2, "setbeamerfont" to 2, "setbeamersize" to 1, "setbeamertemplate" to 1,
        "addtobeamertemplate" to 3, "usebackgroundtemplate" to 1, "beamertemplatenavigationsymbolsempty" to 0,
        "metroset" to 1, "molochset" to 1,
    )
    private val LOADING = setOf("usetheme", "usecolortheme", "usefonttheme", "useinnertheme", "useoutertheme")
    private val COLORS = setOf("\\definecolor", "\\providecolor", "\\colorlet")

    private class Command(val name: String, val from: Int, val to: Int)

    private class Change(val from: Int, val to: Int, val text: String)

    private val ESCAPED_OR_COMMENT = Regex("""\\[\s\S]|%[^\n]*""")

    /** The source with comments replaced by spaces, so that offsets stay. */
    private fun maskComments(source: String): String =
        ESCAPED_OR_COMMENT.replace(source) { if (it.value.startsWith("%")) " ".repeat(it.value.length) else it.value }

    private fun preamble(source: String): String {
        val start = TikzTex.documentStart(source)
        return if (start < 0) source else source.substring(0, start)
    }

    private val NAME = Regex("""\\([A-Za-z]+)""")

    /** Reads the arguments of a command, one group after the other. */
    private class Arguments(private val text: String, var end: Int) {
        fun group(open: Char, spaced: Boolean = true): Boolean {
            var next = end
            if (spaced) while (next < text.length && text[next].isWhitespace()) next++
            if (text.getOrNull(next) != open) return false
            end = when (open) {
                '<' -> text.indexOf('>', next).takeIf { it >= 0 }?.plus(1)
                else -> TikzTex.groupEnd(text, next)
            } ?: return false
            return true
        }

        fun groups(open: Char, spaced: Boolean = true) {
            while (group(open, spaced)) Unit
        }
    }

    private fun themeCommands(source: String): List<Command> {
        val text = maskComments(preamble(source))
        val inside = TikzTex.collectDefinitions(text)
        val found = mutableListOf<Command>()
        var match = NAME.find(text)
        while (match != null) {
            val from = match.range.first
            val name = match.groupValues[1]
            var next = match.range.last + 1
            val required = COMMANDS[name]
            if (required != null && inside.none { it.from < from && from < it.to }) {
                val arguments = Arguments(text, next)
                if (text.getOrNull(next) == '*') arguments.end++
                arguments.group('<', spaced = false)
                val complete = (1..required).all {
                    arguments.groups('[')
                    arguments.group('{')
                }
                if (complete) {
                    if (name == "setbeamertemplate") {
                        // `{name}[option]...{arguments}` or `{name}{definition}`.
                        if (arguments.group('[')) {
                            arguments.groups('[', spaced = false)
                            arguments.groups('{', spaced = false)
                        } else {
                            arguments.group('{')
                        }
                    }
                    found.add(Command(name, from, arguments.end))
                    next = arguments.end
                }
            }
            match = NAME.find(text, next)
        }
        return found
    }

    private val MARKED_BEGIN = Regex("""^[ \t]*% acadus:theme begin[^\n]*\n""", RegexOption.MULTILINE)
    private val MARKED_END = Regex("""^[ \t]*% acadus:theme end""", RegexOption.MULTILINE)

    /** Between the two comments, without them. */
    private fun marked(source: String): Pair<Int, Int>? {
        val text = preamble(source)
        val from = (MARKED_BEGIN.find(text) ?: return null).range.last + 1
        val end = MARKED_END.find(text, from) ?: return null
        return from to end.range.first
    }

    private val COLOR_NAME = Regex("""\{\s*([^{}]+?)\s*\}""")

    /** What makes the look of a deck, as it goes into another one. */
    fun of(source: String): String {
        marked(source)?.let { (from, to) -> return source.substring(from, to).trimEnd() }
        val commands = themeCommands(source).map { it.from to source.substring(it.from, it.to) }
        val colors = TikzTex.collectDefinitions(preamble(source)).filter { definition ->
            val name = COLOR_NAME.find(definition.text)?.groupValues?.get(1)
            definition.command in COLORS && name != null && commands.any { name in it.second }
        }
        return (colors.map { it.from to it.text } + commands).sortedBy { it.first }.joinToString("\n") { it.second }
    }

    /** [source] with its theme part replaced. Everything else stays byte for byte. */
    fun replace(source: String, theme: String): String {
        val range = marked(source)
        val commands = themeCommands(source)
        val changes = mutableListOf<Change>()
        fun removal(command: Command, text: (whole: Boolean) -> String = { "" }): Change {
            // The whole line when nothing else is on it.
            val lineStart = source.lastIndexOf('\n', command.from - 1) + 1
            val lineEnd = source.indexOf('\n', command.to)
            val alone = source.substring(lineStart, command.from).isBlank() && lineEnd >= 0 && source.substring(command.to, lineEnd).isBlank()
            return if (alone) Change(lineStart, lineEnd + 1, text(true)) else Change(command.from, command.to, text(false))
        }
        if (range != null) {
            changes.add(Change(range.first, range.second, "$theme\n"))
            // A theme loaded elsewhere would win over the new one, or lose to it. Settings of the person stay.
            commands.filter { it.name in LOADING && (it.to <= range.first || it.from >= range.second) }.forEach { changes.add(removal(it)) }
        } else {
            val block = "$BEGIN\n$theme\n$END\n"
            if (commands.isEmpty()) {
                val at = afterDocumentClass(source)
                changes.add(Change(at, at, if (source.getOrNull(at - 1) == '\n') block else "\n$block"))
            } else {
                changes.add(removal(commands.first()) { whole -> if (whole) block else "\n$block" })
                commands.drop(1).forEach { changes.add(removal(it)) }
            }
        }
        val next = StringBuilder()
        var at = 0
        for (change in changes.sortedBy { it.from }) {
            next.append(source, at, change.from).append(change.text)
            at = change.to
        }
        return next.append(source, at, source.length).toString()
    }

    private val DOCUMENT_CLASS = Regex("""\\documentclass\s*(\[[^\]]*\])?\s*\{[^}]*\}""")

    private fun afterDocumentClass(source: String): Int {
        val text = maskComments(source)
        val end = (DOCUMENT_CLASS.find(text) ?: return 0).range.last + 1
        val line = source.indexOf('\n', end)
        return if (line >= 0 && text.substring(end, line).isBlank()) line + 1 else end
    }

    private class Loading(commands: String, val prefix: String, val suffix: String) {
        val pattern = Regex("""\\(?:$commands)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}""")
    }

    private val LOADS = listOf(
        Loading("usepackage|RequirePackage", "", ".sty"),
        Loading("usetheme", "beamertheme", ".sty"),
        Loading("usecolortheme", "beamercolortheme", ".sty"),
        Loading("usefonttheme", "beamerfonttheme", ".sty"),
        Loading("useinnertheme", "beamerinnertheme", ".sty"),
        Loading("useoutertheme", "beameroutertheme", ".sty"),
        Loading("documentclass|LoadClass", "", ".cls"),
    )
    private val OPTIONAL = Regex("""\\IfFileExists\s*\{([^}]*)\}""")
    private val FILE_NAME = Regex("""[\w./+-]+""")

    /** Style files that the preamble loads, such as `beamerthemeMadrid.sty`. */
    fun neededFiles(source: String): List<String> {
        val text = maskComments(preamble(source))
        // A package behind `\IfFileExists` is optional.
        val optional = OPTIONAL.findAll(text).map { it.groupValues[1] }.toSet()
        return LOADS.flatMap { loading ->
            loading.pattern.findAll(text).flatMap { it.groupValues[1].split(',') }.map { it.trim() }
                .filter { FILE_NAME.matches(it) }.map { "${loading.prefix}$it${loading.suffix}" }
        }.filter { it !in optional }.distinct()
    }
}
