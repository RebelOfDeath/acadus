package com.jetbrains.acadus.inspection

import com.intellij.codeInspection.*
import com.intellij.openapi.components.service
import com.intellij.psi.PsiElement
import com.intellij.psi.PsiElementVisitor
import com.jetbrains.acadus.AcadusBundle
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.StalenessDetector
import com.jetbrains.acadus.model.StaleReason

class LaTeXStaleArtifactInspection : LocalInspectionTool() {

    companion object {
        private val FIGURE_COMMENT = Regex("""%\s*acadus:figure\s+id=([A-Za-z0-9_]+)""")
        private val VALUE_MACRO = Regex("""\\acadusvalue\s*\{([A-Za-z0-9_]+)\}""")
    }

    override fun buildVisitor(holder: ProblemsHolder, isOnTheFly: Boolean): PsiElementVisitor {
        return object : PsiElementVisitor() {
            override fun visitElement(element: PsiElement) {
                if (element.firstChild != null) return

                val text = element.text
                val artifactId = FIGURE_COMMENT.find(text)?.groupValues?.get(1)
                    ?: VALUE_MACRO.find(text)?.groupValues?.get(1)
                    ?: return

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
                            AcadusBundle.message("inspection.staleArtifact"),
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
