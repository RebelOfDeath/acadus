package com.jetbrains.acadus.inspection

import com.intellij.codeInspection.*
import com.intellij.openapi.components.service
import com.intellij.psi.PsiElement
import com.intellij.psi.PsiElementVisitor
import com.intellij.psi.PsiFile
import com.jetbrains.acadus.AcadusBundle
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.StalenessDetector
import com.jetbrains.acadus.model.StaleReason

class StaleArtifactInspection : LocalInspectionTool() {

    companion object {
        private val ANCHOR_PATTERN = Regex("""<!--\s*acadus:(figure|value)\s+id=([A-Za-z0-9_]+)\s*-->""")
    }

    override fun buildVisitor(holder: ProblemsHolder, isOnTheFly: Boolean): PsiElementVisitor {
        return object : PsiElementVisitor() {
            override fun visitElement(element: PsiElement) {
                if (element.firstChild != null) return

                val text = element.text
                val match = ANCHOR_PATTERN.find(text) ?: return
                val artifactId = match.groupValues[2]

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
                    StaleReason.NONE -> {}
                }
            }
        }
    }
}
