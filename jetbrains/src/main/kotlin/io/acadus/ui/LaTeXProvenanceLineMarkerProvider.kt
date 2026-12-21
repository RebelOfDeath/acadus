package io.acadus.ui

import com.intellij.codeInsight.daemon.LineMarkerInfo
import com.intellij.codeInsight.daemon.LineMarkerProvider
import com.intellij.openapi.components.service
import com.intellij.openapi.editor.markup.GutterIconRenderer
import com.intellij.psi.PsiElement
import io.acadus.AcadusBundle
import io.acadus.AcadusIcons
import io.acadus.engine.FingerprintService
import io.acadus.engine.ProvenanceGraphService
import io.acadus.engine.StalenessDetector
import io.acadus.model.ArtifactKind
import io.acadus.model.StaleReason

class LaTeXProvenanceLineMarkerProvider : LineMarkerProvider {

    companion object {
        private val FIGURE_COMMENT = Regex("""%\s*acadus:figure\s+id=([A-Za-z0-9_]+)""")
        private val VALUE_MACRO = Regex("""\\acadusvalue\s*\{([A-Za-z0-9_]+)\}""")
    }

    override fun getLineMarkerInfo(element: PsiElement): LineMarkerInfo<*>? {
        if (element.firstChild != null) return null

        val text = element.text
        val artifactId = FIGURE_COMMENT.find(text)?.groupValues?.get(1)
            ?: VALUE_MACRO.find(text)?.groupValues?.get(1)
            ?: return null

        val project = element.project
        val graphService = project.service<ProvenanceGraphService>()
        val producer = graphService.producerForArtifact(artifactId) ?: return null

        val detector = project.service<StalenessDetector>()
        val status = detector.statusFor(artifactId)

        val isStale = status.reason != StaleReason.NONE
        val icon = if (isStale) AcadusIcons.GutterStale else AcadusIcons.GutterFresh

        val fingerprint = graphService.graph().fingerprints[producer.id]
        val artifact = producer.artifacts.firstOrNull { it.id == artifactId }
        val currentValue = if (artifact?.kind == ArtifactKind.VALUE) {
            runCatching { FingerprintService(element.project).extractFormattedValue(artifact) }.getOrNull()
        } else null

        val tooltip = buildString {
            if (currentValue != null) {
                append("$artifactId = $currentValue\n\n")
            }
            append(AcadusBundle.message("provenance.producedBy", producer.runSummary))
            append("\n")
            append(AcadusBundle.message("provenance.inputs", producer.inputs.joinToString(", ")))
            if (artifact != null) {
                append("\n")
                append(AcadusBundle.message("provenance.output", artifact.path))
            }
            if (fingerprint != null) {
                append("\n")
                append(AcadusBundle.message("provenance.commit", fingerprint.producedAtCommit?.take(7) ?: "unknown"))
                if (fingerprint.producedAtIso != null) {
                    append("\n")
                    append(AcadusBundle.message("provenance.timestamp", readableTime(fingerprint.producedAtIso)))
                }
            }
            if (isStale) {
                append("\n\n")
                append(when (status.reason) {
                    StaleReason.INPUT_CHANGED -> AcadusBundle.message("stale.inputChanged")
                    StaleReason.OUTPUT_MISSING -> AcadusBundle.message("stale.outputMissing")
                    StaleReason.NEVER_PRODUCED -> AcadusBundle.message("stale.neverProduced")
                    StaleReason.VALUE_MISMATCH -> AcadusBundle.message("stale.valueMismatch")
                    StaleReason.OUTPUT_DRIFTED -> AcadusBundle.message("stale.outputDrifted")
                    StaleReason.FINGERPRINT_VERSION -> AcadusBundle.message("stale.fingerprintVersion")
                    StaleReason.NONE -> ""
                })
            }
        }

        return LineMarkerInfo(
            element,
            element.textRange,
            icon,
            { tooltip },
            null,
            GutterIconRenderer.Alignment.LEFT,
            { tooltip }
        )
    }
}

/** An ISO instant as the IDE shows dates ("Today 13:11"); the tooltip showed 2026-12-21T13:11:05.583196509Z. */
internal fun readableTime(iso: String): String =
    runCatching { com.intellij.util.text.DateFormatUtil.formatPrettyDateTime(java.time.Instant.parse(iso).toEpochMilli()) }.getOrDefault(iso)
