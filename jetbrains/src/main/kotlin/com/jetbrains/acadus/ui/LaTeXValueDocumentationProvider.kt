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

        // Walk up the PSI tree from the element under the cursor.
        // The TeXiFy LatexCommands node's text IS the full "\acadusvalue{id}" string,
        // so we find it quickly without relying on file-text offset arithmetic.
        var el: PsiElement? = ctx
        while (el != null) {
            val text = el.text ?: break
            val ctxRel = ctx.textOffset - el.textOffset
            if (ctxRel >= 0) {
                for (match in VALUE_MACRO.findAll(text)) {
                    if (match.range.first > ctxRel) break   // past the cursor
                    if (ctxRel in match.range) {
                        return buildDoc(match.groupValues[1], ctx)
                    }
                }
            }
            if (el is com.intellij.psi.PsiFile) break
            el = el.parent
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
