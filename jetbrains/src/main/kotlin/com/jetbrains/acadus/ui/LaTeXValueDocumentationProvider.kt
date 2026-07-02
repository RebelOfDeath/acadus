package com.jetbrains.acadus.ui

import com.intellij.lang.documentation.AbstractDocumentationProvider
import com.intellij.lang.documentation.DocumentationMarkup
import com.intellij.openapi.components.service
import com.intellij.psi.PsiElement
import com.jetbrains.acadus.engine.FingerprintService
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.model.ArtifactKind

/**
 * Hover documentation for \acadusvalue{id} macros in .tex files.
 *
 * Shows a rich popup when the user hovers over (or presses Ctrl+Q on) a
 * \acadusvalue{id} command. Registered for both "PLAIN_TEXT" (no TeXiFy)
 * and "Latex" (with TeXiFy) so it works in either environment.
 */
class LaTeXValueDocumentationProvider : AbstractDocumentationProvider() {

    companion object {
        private val VALUE_MACRO = Regex("""\\acadusvalue\s*\{([A-Za-z0-9_]+)\}""")
    }

    override fun generateHoverDoc(element: PsiElement, originalElement: PsiElement?): String? =
        docFor(element)

    override fun generateDoc(element: PsiElement, originalElement: PsiElement?): String? =
        docFor(element)

    private fun docFor(element: PsiElement): String? {
        val vFile = element.containingFile?.virtualFile ?: return null
        if (vFile.extension?.lowercase() != "tex") return null

        val fileText = element.containingFile?.text ?: return null
        val offset = element.textOffset
        // Search a window around the element offset to catch any part of the macro
        val searchStart = maxOf(0, offset - 30)
        val searchEnd = minOf(fileText.length, offset + element.textLength + 30)

        for (match in VALUE_MACRO.findAll(fileText, searchStart)) {
            if (match.range.first >= searchEnd) break
            if (offset >= match.range.first && offset <= match.range.last) {
                return buildDoc(match.groupValues[1], element)
            }
        }
        return null
    }

    private fun buildDoc(artifactId: String, element: PsiElement): String {
        val project = element.project
        val graphService = project.service<ProvenanceGraphService>()
        val producer = graphService.producerForArtifact(artifactId)
        val artifact = producer?.artifacts?.firstOrNull { it.id == artifactId && it.kind == ArtifactKind.VALUE }

        val currentValue = if (artifact != null) {
            runCatching { FingerprintService(project).extractFormattedValue(artifact) }.getOrNull()
        } else null

        return buildString {
            append(DocumentationMarkup.DEFINITION_START)
            append("<b>$artifactId</b>")
            if (currentValue != null) append(" = <code>$currentValue</code>")
            append(DocumentationMarkup.DEFINITION_END)

            append(DocumentationMarkup.CONTENT_START)
            when {
                artifact == null -> append("Unknown artifact — check manifest.yaml")
                currentValue != null -> append("Value from <code>${artifact.path}</code>")
                else -> append("Not yet computed — run <b>Regenerate All Stale</b>")
            }
            append(DocumentationMarkup.CONTENT_END)
        }
    }
}
