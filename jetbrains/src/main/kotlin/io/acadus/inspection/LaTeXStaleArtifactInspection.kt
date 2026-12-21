package io.acadus.inspection

import com.intellij.codeInspection.*
import com.intellij.openapi.components.service
import com.intellij.psi.PsiElement
import com.intellij.psi.PsiElementVisitor
import io.acadus.AcadusBundle
import io.acadus.engine.ProvenanceGraphService
import io.acadus.engine.StalenessDetector
import io.acadus.model.StaleReason

class LaTeXStaleArtifactInspection : LocalInspectionTool() {

    companion object {
        private val FIGURE_COMMENT = Regex("""%\s*acadus:figure\s+id=([A-Za-z0-9_]+)""")
        private val VALUE_MACRO = Regex("""\\acadusvalue\s*\{([A-Za-z0-9_]+)\}""")
        private const val MIN_LENGTH = 15
        private const val MAX_LENGTH = 200
    }

    /**
     * The id a figure comment or a value macro binds. A comment is one leaf. TeXiFy's PSI makes
     * `\acadusvalue{id}` a command element of several tokens (the name, the group, the text), so no leaf
     * holds the macro: it is the element whose whole text is the macro, checked by length first since most
     * elements are far longer, and not any element that only wraps another with the same text.
     */
    private fun artifactIdOf(element: PsiElement): String? {
        if (element.firstChild == null) return FIGURE_COMMENT.find(element.text)?.groupValues?.get(1)
        if (element.textLength !in MIN_LENGTH..MAX_LENGTH) return null
        val text = element.text
        val id = VALUE_MACRO.matchEntire(text)?.groupValues?.get(1) ?: return null
        return if (element.children.any { it.text == text }) null else id
    }

    override fun buildVisitor(holder: ProblemsHolder, isOnTheFly: Boolean): PsiElementVisitor {
        return object : PsiElementVisitor() {
            override fun visitElement(element: PsiElement) {
                val artifactId = artifactIdOf(element) ?: return

                val project = element.project
                val graphService = project.service<ProvenanceGraphService>()

                if (graphService.producerForArtifact(artifactId) == null) {
                    holder.registerProblem(
                        element,
                        AcadusBundle.message("inspection.unknownArtifactId", artifactId),
                        ProblemHighlightType.WARNING
                    )
                    return
                }

                val detector = project.service<StalenessDetector>()
                val status = detector.statusFor(artifactId)

                when (status.reason) {
                    StaleReason.INPUT_CHANGED,
                    StaleReason.FINGERPRINT_VERSION,
                    StaleReason.OUTPUT_MISSING,
                    StaleReason.NEVER_PRODUCED -> {
                        holder.registerProblem(
                            element,
                            staleMessage(artifactId, status.reason, graphService.producerForArtifact(artifactId)?.id ?: "unknown"),
                            ProblemHighlightType.WARNING
                        )
                    }
                    StaleReason.VALUE_MISMATCH -> {
                        holder.registerProblem(
                            element,
                            AcadusBundle.message("inspection.valueMismatch"),
                            ProblemHighlightType.WARNING
                        )
                    }
                    StaleReason.OUTPUT_DRIFTED -> {
                        holder.registerProblem(
                            element,
                            AcadusBundle.message("stale.outputDrifted"),
                            ProblemHighlightType.WARNING
                        )
                    }
                    StaleReason.NONE -> {}
                }
            }
        }
    }
}

/** What a stale value says on hover: which result, why, and from which producer. It used to be one generic sentence. */
internal fun staleMessage(artifactId: String, reason: StaleReason, producerId: String): String =
    AcadusBundle.message("inspection.staleArtifact", artifactId, io.acadus.ui.reasonText(reason).replaceFirstChar { it.lowercase() }, producerId)
