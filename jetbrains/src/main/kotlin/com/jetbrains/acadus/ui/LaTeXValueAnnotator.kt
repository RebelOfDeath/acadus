package com.jetbrains.acadus.ui

import com.intellij.lang.annotation.AnnotationHolder
import com.intellij.lang.annotation.Annotator
import com.intellij.lang.annotation.HighlightSeverity
import com.intellij.openapi.components.service
import com.intellij.openapi.util.TextRange
import com.intellij.psi.PsiElement
import com.jetbrains.acadus.engine.FingerprintService
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.model.ArtifactKind

/**
 * Hover tooltip for \acadusvalue{id} macros in LaTeX files.
 *
 * Shows the current bound value as a popup when the user hovers over the command,
 * and shows it in the status bar when the cursor is on the range.
 *
 * Registered for the Latex language (requires TeXiFy IDEA); see acadus-texify.xml.
 */
class LaTeXValueAnnotator : Annotator {

    companion object {
        private val VALUE_MACRO = Regex("""\\acadusvalue\s*\{([A-Za-z0-9_]+)\}""")
    }

    override fun annotate(element: PsiElement, holder: AnnotationHolder) {
        if (element.firstChild != null) return
        val text = element.text

        for (match in VALUE_MACRO.findAll(text)) {
            val artifactId = match.groupValues[1]
            val project = element.project
            val graphService = project.service<ProvenanceGraphService>()
            val producer = graphService.producerForArtifact(artifactId) ?: continue
            val artifact = producer.artifacts.firstOrNull { it.id == artifactId } ?: continue
            if (artifact.kind != ArtifactKind.VALUE) continue

            val currentValue = runCatching {
                FingerprintService(project).extractFormattedValue(artifact)
            }.getOrNull()

            val range = TextRange(
                element.textOffset + match.range.first,
                element.textOffset + match.range.last + 1
            )

            val statusMessage = if (currentValue != null) "$artifactId = $currentValue" else "$artifactId (not yet computed)"
            val tooltipHtml = if (currentValue != null) {
                "<html><b>$artifactId</b> = <code>$currentValue</code>" +
                    "<br/><small>${artifact.path}</small></html>"
            } else {
                "<html><b>$artifactId</b> — value not yet computed." +
                    "<br/><small>Run <b>Regenerate All</b> to compute it.</small></html>"
            }

            holder.newAnnotation(HighlightSeverity.INFORMATION, statusMessage)
                .range(range)
                .tooltip(tooltipHtml)
                .needsUpdateOnTyping(false)
                .create()
        }
    }
}
