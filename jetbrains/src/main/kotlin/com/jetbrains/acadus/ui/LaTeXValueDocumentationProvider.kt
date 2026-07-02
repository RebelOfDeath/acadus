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
 * Registered for "PLAIN_TEXT" (no TeXiFy) and "Latex" (with TeXiFy).
 *
 * Key: always use `originalElement` (the actual leaf under the cursor in the .tex
 * file) rather than `element` (the resolved target). When TeXiFy resolves
 * \acadusvalue to its definition in acadus.sty, `element` points into a .sty file
 * and the extension check would bail out. `originalElement` always stays in the
 * .tex file the user is editing.
 */
class LaTeXValueDocumentationProvider : AbstractDocumentationProvider() {

    companion object {
        private val VALUE_MACRO = Regex("""\\acadusvalue\s*\{([A-Za-z0-9_]+)\}""")
    }

    override fun generateHoverDoc(element: PsiElement, originalElement: PsiElement?): String? =
        docForContext(originalElement ?: element)

    override fun generateDoc(element: PsiElement, originalElement: PsiElement?): String? =
        docForContext(originalElement ?: element)

    private fun docForContext(ctx: PsiElement): String? {
        val vFile = ctx.containingFile?.virtualFile ?: return null
        if (vFile.extension?.lowercase() != "tex") return null

        val fileText = ctx.containingFile?.text
            ?: ctx.containingFile?.viewProvider?.document?.text
            ?: return null
        val offset = ctx.textOffset
        if (offset < 0 || offset > fileText.length) return null

        // Search a window around the cursor offset for \acadusvalue{id}
        val searchStart = maxOf(0, offset - 50)

        for (match in VALUE_MACRO.findAll(fileText, searchStart)) {
            if (match.range.first > offset + 50) break
            if (offset in match.range.first..match.range.last) {
                return buildDoc(match.groupValues[1], ctx)
            }
        }
        return null
    }

    private fun buildDoc(artifactId: String, ctx: PsiElement): String {
        val project = ctx.project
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
