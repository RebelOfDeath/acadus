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

        /** Longer than any `\acadusvalue{id}` with its whitespace; longer elements are skipped before their text is built. */
        private const val MAX_MACRO_LENGTH = 256
    }

    override fun annotate(element: PsiElement, holder: AnnotationHolder) {
        // Annotators see every element up to the file; building the text of each is quadratic.
        if (element.textLength > MAX_MACRO_LENGTH) return
        val text = element.text
        // matchEntire: element text must BE exactly the macro (e.g. LatexCommands).
        // startsWith alone also matches larger parent elements, causing duplicate tooltips.
        val match = VALUE_MACRO.matchEntire(text.trimEnd()) ?: return
        // If any direct child also matches the full pattern this element is an outer wrapper
        // (e.g. LatexContent containing only a LatexCommands with the same text).
        // Skip it so only the innermost element creates the annotation.
        if (element.children.any { VALUE_MACRO.matches(it.text.trimEnd()) }) return
        val artifactId = match.groupValues[1]
        val project = element.project
        val graphService = project.service<ProvenanceGraphService>()
        val producer = graphService.producerForArtifact(artifactId) ?: return
        val artifact = producer.artifacts.firstOrNull { it.id == artifactId } ?: return
        if (artifact.kind != ArtifactKind.VALUE) return

        val currentValue = runCatching {
            FingerprintService(project).extractFormattedValue(artifact)
        }.getOrNull()

        val range = TextRange(
            element.textOffset,
            element.textOffset + match.range.last + 1
        )

        val statusMessage = if (currentValue != null) "$artifactId = $currentValue" else "$artifactId (not yet computed)"
        // Avoid <code> tags — they render with dark background on dark themes, making text illegible.
        val tooltipHtml = if (currentValue != null) {
            "<html><b>$artifactId</b> = $currentValue<br/><small>${artifact.path}</small></html>"
        } else {
            "<html><b>$artifactId</b>: value not yet computed." +
                "<br/><small>Run <b>Regenerate All</b> to compute it.</small></html>"
        }

        holder.newAnnotation(HighlightSeverity.INFORMATION, statusMessage)
            .range(range)
            .tooltip(tooltipHtml)
            .needsUpdateOnTyping(false)
            .create()
    }
}
