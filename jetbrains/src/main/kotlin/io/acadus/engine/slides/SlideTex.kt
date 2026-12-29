package io.acadus.engine.slides

import io.acadus.engine.tikz.TikzTex
import java.nio.file.Path

/** What the host has to know about a deck without parsing it, which the page does. */
object SlideTex {

    private val BEAMER = Regex("""\\documentclass\s*(?:\[[^\]]*\])?\s*\{\s*beamer\s*\}""")
    private val FRAME = Regex("""\\begin\s*\{frame\}""")

    /** Whether [source] is a Beamer document, or a part of one that has slides. */
    fun isDeck(source: String): Boolean {
        if (!source.contains("beamer") && !source.contains("{frame}")) return false
        val code = TikzTex.stripComments(source)
        return BEAMER.containsMatchIn(code) || (!code.contains("\\documentclass") && FRAME.containsMatchIn(code))
    }

    /** Where each slide starts, in order: a frame, or a `\maketitle` between frames. The rules are those of `parseDeck`. */
    fun slides(source: String): List<Int> {
        val found = mutableListOf<Int>()
        val definitions = TikzTex.collectDefinitions(source)
        val start = TikzTex.documentStart(source)
        var inFrame = false
        TikzTex.commands(source) { command ->
            val environment = if (command.name == "\\begin" || command.name == "\\end") TikzTex.environment(source, command) else null
            val definition = definitions.firstOrNull { command.from >= it.from && command.from < it.to }
            val begins = command.name == "\\begin"
            when {
                definition != null -> definition.to
                environment != null && begins && TikzTex.isVerbatim(environment.first) -> TikzTex.verbatimEnd(source, environment)
                environment?.first == "document" && !begins -> END
                command.name == "\\iffalse" && !inFrame -> source.indexOf("\\fi", command.to).takeIf { it >= 0 }?.plus(3)
                command.from < start -> null
                environment?.first == "frame" -> {
                    if (begins) found.add(command.from)
                    inFrame = begins
                    null
                }
                // A frame that is not closed ends before the next section.
                command.name == "\\section" -> {
                    inFrame = false
                    null
                }
                inFrame -> null
                command.name == "\\maketitle" -> {
                    found.add(command.from)
                    null
                }
                command.name == "\\frame" -> frameCommandEnd(source, command.to)?.also { found.add(command.from) }
                else -> null
            }
        }
        return found
    }

    /** Stops [TikzTex.commands]. */
    private const val END = -1

    private val FRAME_OPTIONS = Regex("""\s*(?:<[^<>]*>\s*)?(?:\[[^\]]*\]\s*)*""")

    /** Where `\frame<...>[...]{...}` ends. Null without a body. */
    private fun frameCommandEnd(source: String, after: Int): Int? {
        val open = FRAME_OPTIONS.matchAt(source, after)?.range?.last?.plus(1)?.coerceAtLeast(after) ?: after
        return if (source.getOrNull(open) == '{') TikzTex.groupEnd(source, open) else null
    }

    /** The slide at [offset], or the last one before it. */
    fun slideAt(source: String, offset: Int): Int = maxOf(0, slides(source).count { it <= offset } - 1)

    private val THEME_PREFIX = Regex("^beamer(?:color|font|inner|outer)?theme(?=.)")
    private val LOOK = Regex("""\.(png|jpe?g|eps|svg|sty|cls)$""", RegexOption.IGNORE_CASE)
    private val READ = Regex("""\.(png|jpe?g|pdf|eps|svg|tex|sty|cls|tikz|bib|csv|dat|txt|py|r|c|cpp|java|js|ts)$""", RegexOption.IGNORE_CASE)

    /**
     * Whether a change of [changed] may change how [deck] looks. TeX writes files beside its sources too, so a PDF that the
     * deck does not name does not count, and neither does the PDF of the deck itself. [text] is the deck, its preamble and
     * what that inputs. Port of `extension/src/slides/reads.ts`.
     */
    fun reads(text: String, deck: Path, rootDir: Path, changed: Path): Boolean {
        val name = changed.fileName.toString()
        if (!READ.containsMatchIn(name)) return false
        val isPdf = name.endsWith(".pdf", ignoreCase = true)
        val stem = name.substringBeforeLast('.')
        if (isPdf && stem == deck.fileName.toString().substringBeforeLast('.')) return false
        // The name by which sources load it: `focus` for `beamerthemefocus.sty`.
        if (text.contains(stem.replace(THEME_PREFIX, ""))) return true
        // An image or a style that only a theme names. Folders with a dot hold the files of tools.
        return !isPdf && LOOK.containsMatchIn(name) && changed.startsWith(rootDir) &&
            rootDir.relativize(changed).none { it.toString().startsWith(".") }
    }

    /** The deck as it is, without marks, in the two parts that a compile takes. */
    fun plain(source: String): MarkedSource {
        val start = TikzTex.documentStart(source)
        if (start < 0) return MarkedSource("", "\\begin{document}${source.trimEnd()}\n\\end{document}\n")
        // Comment lines stand for the preamble, so that TeX names the lines of the document.
        return MarkedSource(source.substring(0, start), "%\n".repeat(source.substring(0, start).count { it == '\n' }) + source.substring(start))
    }
}
