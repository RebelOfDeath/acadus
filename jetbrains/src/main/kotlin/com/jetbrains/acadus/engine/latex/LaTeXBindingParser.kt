package com.jetbrains.acadus.engine.latex

import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.util.TextRange
import com.intellij.openapi.vfs.VfsUtilCore
import com.intellij.openapi.vfs.VirtualFile
import com.jetbrains.acadus.engine.BindingParser
import com.jetbrains.acadus.model.*

/**
 * Parses LaTeX files for Acadus bindings.
 *
 * Binding syntax:
 * - Figure: `% acadus:figure id=fig_loss` before `\includegraphics{...}`
 * - Value: `\acadusvalue{acc}` referencing a generated command from acadus-values.tex
 *
 * Uses a regex + brace-aware scanner (no TeXiFy PSI dependency).
 */
class LaTeXBindingParser(private val project: Project) : BindingParser {

    companion object {
        private val FIGURE_COMMENT = Regex("""%\s*acadus:figure\s+id=([A-Za-z0-9_]+)""")
        private val INCLUDEGRAPHICS = Regex("""\\includegraphics\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}""")
        private val VALUE_MACRO = Regex("""\\acadusvalue\s*\{([A-Za-z0-9_]+)\}""")
        private val INPUT_CMD = Regex("""\\(?:input|include)\s*\{([^}]+)\}""")
        private val TEX_ROOT_MAGIC = Regex("""%\s*!TEX\s+root\s*=\s*(.+)""", RegexOption.IGNORE_CASE)
        private val DOCUMENT_CLASS = Regex("""\\documentclass""")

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

        return BindingParseResult(bindings, problems)
    }

    override fun rangeFor(binding: Binding, file: VirtualFile): TextRange? {
        if (binding.startOffset >= 0 && binding.endOffset > binding.startOffset) {
            return TextRange(binding.startOffset, binding.endOffset)
        }
        return null
    }

    internal fun parseContent(content: String, manuscriptPath: String): BindingParseResult {
        val bindings = mutableListOf<Binding>()
        val problems = mutableListOf<BindingProblem>()

        parseFigureBindings(content, manuscriptPath, bindings)
        parseValueMacros(content, manuscriptPath, bindings)

        return BindingParseResult(bindings, problems)
    }

    private fun parseFigureBindings(
        content: String,
        manuscriptPath: String,
        bindings: MutableList<Binding>
    ) {
        for (commentMatch in FIGURE_COMMENT.findAll(content)) {
            val artifactId = commentMatch.groupValues[1]
            val afterComment = commentMatch.range.last + 1

            val remaining = content.substring(afterComment)
            val graphicsMatch = INCLUDEGRAPHICS.find(remaining) ?: continue

            val gap = remaining.substring(0, graphicsMatch.range.first)
            if (gap.trim().isNotEmpty() && gap.count { it == '\n' } > 2) continue

            bindings.add(Binding(
                artifactId = artifactId,
                manuscriptPath = manuscriptPath,
                startOffset = commentMatch.range.first,
                endOffset = afterComment + graphicsMatch.range.last + 1,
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
