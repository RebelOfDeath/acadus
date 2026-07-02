package com.jetbrains.acadus.completion

import com.intellij.codeInsight.completion.*
import com.intellij.codeInsight.lookup.LookupElementBuilder
import com.intellij.openapi.components.service
import com.intellij.patterns.PlatformPatterns
import com.intellij.util.ProcessingContext
import com.jetbrains.acadus.engine.ProvenanceGraphService

/**
 * A4: Completes Acadus artifact ids inside anchor comments in Markdown files.
 *
 * Triggers inside `<!--acadus:value id=` and `<!-- acadus:figure id=` patterns.
 * Uses text inspection rather than PSI pattern matching to stay simple and robust
 * across different Markdown PSI structures.
 */
class AnchorCompletionContributor : CompletionContributor() {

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
                    val file = parameters.originalFile
                    val ext = file.virtualFile?.extension?.lowercase() ?: return
                    if (ext != "md" && ext != "qmd") return

                    val offset = parameters.offset
                    val text = parameters.editor.document.text
                    val before = text.substring(0, offset)

                    // Only fire if we're inside an acadus anchor id= attribute.
                    val trigger = Regex("""<!--\s*acadus:(value|figure)\s+id=\s*$""")
                    if (!trigger.containsMatchIn(before)) return

                    val graphService = parameters.originalFile.project.service<ProvenanceGraphService>()
                    val allArtifacts = graphService.graph().producers.flatMap { it.artifacts }

                    for (artifact in allArtifacts) {
                        result.addElement(
                            LookupElementBuilder.create(artifact.id)
                                .withTypeText(artifact.kind.name.lowercase())
                                .withTailText(" → ${artifact.path}", true)
                        )
                    }
                }
            }
        )
    }
}
