package com.jetbrains.acadus.engine.latex

import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.util.TextRange
import com.intellij.openapi.vfs.VfsUtilCore
import com.intellij.openapi.vfs.VirtualFile
import com.jetbrains.acadus.engine.BindingParser
import com.jetbrains.acadus.settings.AcadusProjectSettings
import com.jetbrains.acadus.model.*

/**
 * Parses LaTeX files for Acadus bindings using regex + brace-aware scanning.
 *
 * Figure binding (two styles):
 *   % acadus:figure id=fig_loss
 *   \includegraphics{figures/loss.pdf}
 *
 *   \includegraphics[width=0.8\textwidth,acadus=fig_loss]{figures/loss.pdf}
 *
 * Value binding:
 *   \acadusvalue{acc}
 *
 * The generated values file (acadus-values.tex) is read to populate renderedText
 * for value bindings when available.
 */
data class SentenceSpan(val text: String, val startOffset: Int, val endOffset: Int)

class LaTeXBindingParser(private val project: Project) : BindingParser {

    companion object {
        private val FIGURE_COMMENT = Regex("""%\s*acadus:figure\s+id=([A-Za-z0-9_]+)""")
        private val INCLUDEGRAPHICS_WITH_OPTS =
            Regex("""\\includegraphics\s*\[([^\]]*)\]\s*\{([^}]+)\}""")
        private val INCLUDEGRAPHICS_NO_OPTS =
            Regex("""\\includegraphics\s*\{([^}]+)\}""")
        private val ACADUS_OPT_KEY = Regex("""acadus\s*=\s*([A-Za-z0-9_]+)""")
        private val VALUE_MACRO = Regex("""\\acadusvalue\s*\{([A-Za-z0-9_]+)\}""")
        private val VERBATIM_ENV = Regex("""\\begin\{(verbatim|lstlisting|minted)\}.*?\\end\{\1\}""", RegexOption.DOT_MATCHES_ALL)
        private val GENERATED_VALUE_DEF =
            Regex("""\\(?:def|newcommand)\s*(?:\\csname\s+acadus@([A-Za-z0-9_]+)\s*\\endcsname|\\acadus([A-Za-z0-9]+))\s*\{([^}]*)\}""")

        fun createIfAvailable(project: Project): LaTeXBindingParser? {
            val baseDir = project.guessProjectDir() ?: return null
            var hasTexFiles = false
            VfsUtilCore.iterateChildrenRecursively(baseDir, { vf ->
                !vf.name.startsWith(".") || vf == baseDir
            }) { vf ->
                if (!vf.isDirectory && vf.extension?.lowercase() == "tex") {
                    hasTexFiles = true
                    return@iterateChildrenRecursively false
                }
                true
            }
            return if (hasTexFiles) LaTeXBindingParser(project) else null
        }
    }

    override fun acceptsFile(file: VirtualFile): Boolean {
        return file.extension?.lowercase() == "tex"
    }

    override fun parseFile(file: VirtualFile): BindingParseResult {
        val content = try {
            String(file.contentsToByteArray(), Charsets.UTF_8)
        } catch (e: Exception) {
            return BindingParseResult(emptyList(), listOf(BindingProblem("Failed to read: ${e.message}", file.path)))
        }
        return parseContent(content, relativePath(file))
    }

    override fun parseAll(): BindingParseResult {
        val baseDir = project.guessProjectDir() ?: return BindingParseResult(emptyList(), emptyList())
        val bindings = mutableListOf<Binding>()
        val problems = mutableListOf<BindingProblem>()

        VfsUtilCore.iterateChildrenRecursively(baseDir, { vf ->
            !vf.name.startsWith(".") || vf == baseDir
        }) { vf ->
            if (!vf.isDirectory && acceptsFile(vf)) {
                val result = parseFile(vf)
                bindings.addAll(result.bindings)
                problems.addAll(result.problems)
            }
            true
        }

        val generatedValues = readGeneratedValues()
        for (binding in bindings) {
            if (binding.kind == ArtifactKind.VALUE && binding.renderedText == null) {
                val latexValue = generatedValues[binding.artifactId]
                if (latexValue != null) {
                    val displayValue = LaTeXValuePropagator.unescapeFromLaTeX(latexValue)
                    val idx = bindings.indexOf(binding)
                    bindings[idx] = binding.copy(renderedText = displayValue)
                }
            }
        }

        return BindingParseResult(bindings, problems)
    }

    override fun rangeFor(binding: Binding, file: VirtualFile): TextRange? {
        if (binding.startOffset >= 0 && binding.endOffset > binding.startOffset) {
            return TextRange(binding.startOffset, binding.endOffset)
        }
        return null
    }

    internal fun parseContent(content: String, manuscriptPath: String): BindingParseResult {
        val cleaned = stripVerbatimRegions(content)
        val bindings = mutableListOf<Binding>()
        val problems = mutableListOf<BindingProblem>()

        parseFigureCommentBindings(cleaned, manuscriptPath, bindings)
        parseFigureOptArgBindings(cleaned, manuscriptPath, bindings)
        parseValueMacros(cleaned, manuscriptPath, bindings)

        return BindingParseResult(bindings, problems)
    }

    private fun parseFigureCommentBindings(
        content: String,
        manuscriptPath: String,
        bindings: MutableList<Binding>
    ) {
        for (commentMatch in FIGURE_COMMENT.findAll(content)) {
            val artifactId = commentMatch.groupValues[1]
            val afterComment = commentMatch.range.last + 1
            val remaining = content.substring(afterComment)

            val graphicsMatch = INCLUDEGRAPHICS_NO_OPTS.find(remaining)
                ?: INCLUDEGRAPHICS_WITH_OPTS.find(remaining)
                ?: continue

            val gap = remaining.substring(0, graphicsMatch.range.first)
            if (gap.replace(Regex("""[\s\n]"""), "").isNotEmpty()) continue

            bindings.add(Binding(
                artifactId = artifactId,
                manuscriptPath = manuscriptPath,
                startOffset = commentMatch.range.first,
                endOffset = afterComment + graphicsMatch.range.last + 1,
                kind = ArtifactKind.FIGURE
            ))
        }
    }

    private fun parseFigureOptArgBindings(
        content: String,
        manuscriptPath: String,
        bindings: MutableList<Binding>
    ) {
        val alreadyBound = bindings.map { it.artifactId }.toSet()

        for (match in INCLUDEGRAPHICS_WITH_OPTS.findAll(content)) {
            val optionalArgs = match.groupValues[1]
            val acadusMatch = ACADUS_OPT_KEY.find(optionalArgs) ?: continue
            val artifactId = acadusMatch.groupValues[1]

            if (artifactId in alreadyBound) continue

            bindings.add(Binding(
                artifactId = artifactId,
                manuscriptPath = manuscriptPath,
                startOffset = match.range.first,
                endOffset = match.range.last + 1,
                kind = ArtifactKind.FIGURE
            ))
        }
    }

    private fun parseValueMacros(
        content: String,
        manuscriptPath: String,
        bindings: MutableList<Binding>
    ) {
        for (match in VALUE_MACRO.findAll(content)) {
            val artifactId = match.groupValues[1]
            bindings.add(Binding(
                artifactId = artifactId,
                manuscriptPath = manuscriptPath,
                startOffset = match.range.first,
                endOffset = match.range.last + 1,
                kind = ArtifactKind.VALUE,
                renderedText = null
            ))
        }
    }

    /**
     * Best-effort paragraph boundaries around [binding]'s macro span, so a changed value can be
     * handed to an AI rewrite backend together with all the prose that references it. A single
     * sentence is often not enough: a qualitative claim ("this confirms strong performance")
     * frequently sits in a sentence adjacent to the one holding the macro itself, within the
     * same paragraph. Heuristic only: a blank line is the only paragraph boundary recognized —
     * it does not special-case LaTeX environment boundaries (\begin{}/\end{}) that aren't
     * themselves separated by a blank line.
     */
    fun paragraphAround(file: VirtualFile, binding: Binding): SentenceSpan? {
        val content = try {
            String(file.contentsToByteArray(), Charsets.UTF_8)
        } catch (_: Exception) {
            return null
        }
        return paragraphAround(content, binding.startOffset, binding.endOffset)
    }

    internal fun paragraphAround(content: String, macroStart: Int, macroEnd: Int): SentenceSpan? {
        if (macroStart < 0 || macroEnd > content.length || macroStart >= macroEnd) return null

        var start = macroStart
        while (start > 0) {
            if (content[start - 1] == '\n' && start >= 2 && content[start - 2] == '\n') break
            start--
        }
        while (start < macroStart && content[start].isWhitespace()) start++

        var end = macroEnd
        while (end < content.length) {
            if (content[end] == '\n' && end + 1 < content.length && content[end + 1] == '\n') break
            end++
        }

        if (end <= start) return null
        return SentenceSpan(content.substring(start, end), start, end)
    }

    /** Every distinct `\acadusvalue{id}` id referenced anywhere within [content]. */
    fun valueMacroIdsIn(content: String): List<String> =
        VALUE_MACRO.findAll(content).map { it.groupValues[1] }.distinct().toList()

    private fun readGeneratedValues(): Map<String, String> {
        val baseDir = project.guessProjectDir() ?: return emptyMap()
        val valuesFile = baseDir.findFileByRelativePath(AcadusProjectSettings.getInstance(project).generatedValuesPath())
            ?: return emptyMap()

        val content = try {
            String(valuesFile.contentsToByteArray(), Charsets.UTF_8)
        } catch (_: Exception) {
            return emptyMap()
        }

        return parseGeneratedValuesContent(content)
    }

    internal fun parseGeneratedValuesContent(content: String): Map<String, String> {
        val values = mutableMapOf<String, String>()

        val csNameDef = Regex("""\\expandafter\\def\\csname\s+acadus@([A-Za-z0-9_]+)\s*\\endcsname\s*\{([^}]*)\}""")
        for (match in csNameDef.findAll(content)) {
            values[match.groupValues[1]] = match.groupValues[2]
        }

        val newCmdDef = Regex("""\\(?:newcommand|renewcommand)\s*\{\\acadus([A-Za-z]+)\}\s*\{([^}]*)\}""")
        for (match in newCmdDef.findAll(content)) {
            val name = match.groupValues[1]
            val id = name.replaceFirstChar { it.lowercase() }
            values.putIfAbsent(id, match.groupValues[2])
        }

        return values
    }

    private fun stripVerbatimRegions(content: String): String {
        return VERBATIM_ENV.replace(content) { match ->
            " ".repeat(match.value.length)
        }
    }

    private fun relativePath(file: VirtualFile): String {
        val baseDir = project.guessProjectDir() ?: return file.path
        val basePath = baseDir.path
        return if (file.path.startsWith(basePath)) {
            file.path.removePrefix(basePath).removePrefix("/")
        } else {
            file.path
        }
    }
}
