package com.jetbrains.acadus.completion

import com.intellij.codeInsight.completion.*
import com.intellij.codeInsight.lookup.LookupElementBuilder
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.VfsUtilCore
import com.intellij.patterns.PlatformPatterns
import com.intellij.util.ProcessingContext

/**
 * A4: Completion for `.acadus/manifest.yaml`.
 *
 * - `script:` / `path:` / `inputs:` → project-relative file paths
 * - `kind:` → figure, value
 *
 * Restricted to the manifest file; plain text scan of the preceding line to
 * detect which key we're completing a value for.
 */
class ManifestCompletionContributor : CompletionContributor() {

    init {
        extend(
            CompletionType.BASIC,
            PlatformPatterns.psiElement(),
            object : CompletionProvider<CompletionParameters>() {
                override fun addCompletions(
                    parameters: CompletionParameters,
                    context: ProcessingContext,
                    result: CompletionResultSet
                ) {
                    val vf = parameters.originalFile.virtualFile ?: return
                    if (!vf.path.endsWith(".acadus/manifest.yaml")) return

                    val doc = parameters.editor.document
                    val offset = parameters.offset
                    val lineNum = doc.getLineNumber(offset)
                    val lineStart = doc.getLineStartOffset(lineNum)
                    val lineText = doc.getText(
                        com.intellij.openapi.util.TextRange(lineStart, offset)
                    ).trimStart()

                    when {
                        lineText.startsWith("kind:") -> {
                            result.addElement(LookupElementBuilder.create("figure"))
                            result.addElement(LookupElementBuilder.create("value"))
                            result.addElement(LookupElementBuilder.create("values"))
                        }
                        lineText.startsWith("script:") || lineText.startsWith("path:") ||
                            lineText.startsWith("- ") || lineText.startsWith("inputs:") -> {
                            addFilePathCompletions(parameters, result)
                        }
                    }
                }
            }
        )
    }

    private fun addFilePathCompletions(parameters: CompletionParameters, result: CompletionResultSet) {
        val project = parameters.originalFile.project
        val baseDir = project.guessProjectDir() ?: return

        val index = com.intellij.openapi.roots.ProjectFileIndex.getInstance(project)
        VfsUtilCore.iterateChildrenRecursively(baseDir, { vf ->
            // Skip hidden dirs except .acadus itself, and excluded folders and virtualenvs.
            vf == baseDir || vf.name == ".acadus" || com.jetbrains.acadus.engine.latex.TexFiles.shouldEnter(vf, index)
        }) { vf ->
            if (!vf.isDirectory) {
                val rel = if (vf.path.startsWith(baseDir.path))
                    vf.path.removePrefix(baseDir.path).removePrefix("/")
                else vf.path
                result.addElement(
                    LookupElementBuilder.create(rel)
                        .withTypeText(vf.extension ?: "")
                )
            }
            true
        }
    }
}
