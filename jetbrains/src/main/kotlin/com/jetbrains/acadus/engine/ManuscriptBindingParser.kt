package com.jetbrains.acadus.engine

import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.util.TextRange
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.vfs.VfsUtilCore
import com.jetbrains.acadus.model.*

class ManuscriptBindingParser(private val project: Project) : BindingParser {

    companion object {
        private val FIGURE_ANCHOR = Regex("""<!--\s*acadus:figure\s+id=([A-Za-z0-9_]+)\s*-->""")
        private val VALUE_OPEN = Regex("""<!--\s*acadus:value\s+id=([A-Za-z0-9_]+)\s*-->""")
        private val VALUE_CLOSE = Regex("""<!--\s*/acadus:value\s*-->""")
    }

    override fun parseFile(file: VirtualFile): BindingParseResult {
        val content = try {
            String(file.contentsToByteArray(), Charsets.UTF_8)
        } catch (e: Exception) {
            return BindingParseResult(emptyList(), listOf(BindingProblem("Failed to read file: ${e.message}", file.path)))
        }

        return parseContent(content, relativePath(file))
    }

    override fun parseAll(): BindingParseResult {
        val baseDir = project.guessProjectDir() ?: return BindingParseResult(emptyList(), emptyList())
        val bindings = mutableListOf<Binding>()
        val problems = mutableListOf<BindingProblem>()

        // D10/W3: honour per-project manuscriptRoot — only scan under that directory.
        val projectSettings = com.jetbrains.acadus.settings.AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }
        val manuscriptRoot = projectSettings.state.manuscriptRoot.ifBlank {
            com.jetbrains.acadus.settings.AcadusSettings.getInstance().state.manuscriptRoot
        }
        val scanRoot = if (manuscriptRoot.isNotBlank()) {
            baseDir.findFileByRelativePath(manuscriptRoot.trimEnd('/')) ?: baseDir
        } else {
            baseDir
        }

        VfsUtilCore.iterateChildrenRecursively(scanRoot, { vf ->
            !vf.name.startsWith(".") || vf == scanRoot
        }) { vf ->
            if (!vf.isDirectory && (vf.extension == "md" || vf.extension == "qmd")) {
                val result = parseFile(vf)
                bindings.addAll(result.bindings)
                problems.addAll(result.problems)
            }
            true
        }

        return BindingParseResult(bindings, problems)
    }

    override fun acceptsFile(file: VirtualFile): Boolean {
        val ext = file.extension?.lowercase()
        return ext == "md" || ext == "qmd"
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
        parseValueBindings(content, manuscriptPath, bindings, problems)

        return BindingParseResult(bindings, problems)
    }

    private fun parseFigureBindings(
        content: String,
        manuscriptPath: String,
        bindings: MutableList<Binding>
    ) {
        for (match in FIGURE_ANCHOR.findAll(content)) {
            val artifactId = match.groupValues[1]
            val anchorEnd = match.range.last + 1

            val imageStart = findImageAfter(content, anchorEnd)
            if (imageStart != null) {
                bindings.add(
                    Binding(
                        artifactId = artifactId,
                        manuscriptPath = manuscriptPath,
                        startOffset = match.range.first,
                        endOffset = imageStart.second,
                        kind = ArtifactKind.FIGURE
                    )
                )
            } else {
                bindings.add(
                    Binding(
                        artifactId = artifactId,
                        manuscriptPath = manuscriptPath,
                        startOffset = match.range.first,
                        endOffset = anchorEnd,
                        kind = ArtifactKind.FIGURE
                    )
                )
            }
        }
    }

    private fun parseValueBindings(
        content: String,
        manuscriptPath: String,
        bindings: MutableList<Binding>,
        problems: MutableList<BindingProblem>
    ) {
        val openMatches = VALUE_OPEN.findAll(content).toList()
        val closeMatches = VALUE_CLOSE.findAll(content).toList()

        val usedCloses = mutableSetOf<Int>()

        for (openMatch in openMatches) {
            val artifactId = openMatch.groupValues[1]
            val valueStart = openMatch.range.last + 1

            val closeMatch = closeMatches.firstOrNull { close ->
                close.range.first > valueStart && close.range.first !in usedCloses
            }

            if (closeMatch == null) {
                problems.add(
                    BindingProblem(
                        "Unmatched acadus value anchor for id '$artifactId'",
                        manuscriptPath,
                        openMatch.range.first
                    )
                )
                continue
            }

            usedCloses.add(closeMatch.range.first)
            val valueEnd = closeMatch.range.first
            val renderedText = content.substring(valueStart, valueEnd)

            bindings.add(
                Binding(
                    artifactId = artifactId,
                    manuscriptPath = manuscriptPath,
                    startOffset = valueStart,
                    endOffset = valueEnd,
                    kind = ArtifactKind.VALUE,
                    renderedText = renderedText
                )
            )
        }

        for (closeMatch in closeMatches) {
            if (closeMatch.range.first !in usedCloses) {
                problems.add(
                    BindingProblem(
                        "Unmatched acadus value close anchor",
                        manuscriptPath,
                        closeMatch.range.first
                    )
                )
            }
        }
    }

    private fun findImageAfter(content: String, afterOffset: Int): Pair<Int, Int>? {
        val remaining = content.substring(afterOffset)
        val imagePattern = Regex("""!\[([^\]]*)\]\(([^)]*)\)""")
        val match = imagePattern.find(remaining) ?: return null
        val gapText = remaining.substring(0, match.range.first)
        if (gapText.trim().isNotEmpty()) return null
        return Pair(afterOffset + match.range.first, afterOffset + match.range.last + 1)
    }

    private fun relativePath(file: VirtualFile): String {
        val baseDir = project.guessProjectDir() ?: return file.path
        // Q4: normalize separators so comparisons work on Windows.
        val basePath = com.intellij.openapi.util.io.FileUtil.toSystemIndependentName(baseDir.path)
        val filePath = com.intellij.openapi.util.io.FileUtil.toSystemIndependentName(file.path)
        return if (filePath.startsWith(basePath)) {
            filePath.removePrefix(basePath).removePrefix("/")
        } else {
            filePath
        }
    }
}
