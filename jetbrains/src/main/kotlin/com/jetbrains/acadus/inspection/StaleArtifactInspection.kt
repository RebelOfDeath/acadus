package com.jetbrains.acadus.inspection

import com.intellij.codeInspection.*
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.psi.PsiElement
import com.intellij.psi.PsiElementVisitor
import com.intellij.psi.PsiFile
import com.jetbrains.acadus.AcadusBundle
import com.jetbrains.acadus.engine.FingerprintService
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.StalenessDetector
import com.jetbrains.acadus.model.StaleReason

class StaleArtifactInspection : LocalInspectionTool() {

    companion object {
        private val ANCHOR_PATTERN = Regex("""<!--\s*acadus:(figure|value)\s+id=([A-Za-z0-9_]+)\s*-->""")
        private val VALUE_BINDING_PATTERN =
            Regex("""(<!--\s*acadus:value\s+id=([A-Za-z0-9_]+)\s*-->)((?:(?!<!--\s*acadus:value)[\s\S])*?)(<!--\s*/acadus:value\s*-->)""")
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
                            ProblemHighlightType.WARNING,
                            ResyncValueQuickFix(artifactId)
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

private class ResyncValueQuickFix(private val artifactId: String) : LocalQuickFix {

    override fun getName() = "Resync value from source artifact"
    override fun getFamilyName() = "Acadus"

    override fun applyFix(project: Project, descriptor: ProblemDescriptor) {
        val graphService = project.service<ProvenanceGraphService>()
        val artifact = graphService.artifactDecl(artifactId) ?: return
        val fingerprintService = FingerprintService(project)
        val expectedValue = fingerprintService.extractFormattedValue(artifact) ?: return

        val file = descriptor.psiElement.containingFile ?: return
        val document = file.viewProvider.document ?: return
        val docText = document.text

        val pattern = Regex(
            """(<!--\s*acadus:value\s+id=${Regex.escape(artifactId)}\s*-->)((?:(?!<!--\s*acadus:value)[\s\S])*?)(<!--\s*/acadus:value\s*-->)"""
        )
        val match = pattern.find(docText) ?: return
        val valueStart = match.groups[2]!!.range.first
        val valueEnd = match.groups[2]!!.range.last + 1

        WriteCommandAction.runWriteCommandAction(project) {
            document.replaceString(valueStart, valueEnd, expectedValue)
        }
    }
}
