package com.jetbrains.acadus.intention

import com.intellij.codeInsight.intention.IntentionAction
import com.intellij.openapi.components.service
import com.intellij.openapi.editor.Editor
import com.intellij.openapi.project.Project
import com.intellij.psi.PsiFile
import com.jetbrains.acadus.AcadusBundle
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.StalenessDetector
import com.jetbrains.acadus.model.StaleReason

class RegenerateIntention : IntentionAction {

    companion object {
        private val ANCHOR_PATTERN = Regex("""<!--\s*acadus:(figure|value)\s+id=([A-Za-z0-9_]+)\s*-->""")
    }

    override fun getText() = AcadusBundle.message("action.regenerateElement")
    override fun getFamilyName() = "Acadus"
    override fun startInWriteAction() = false

    override fun isAvailable(project: Project, editor: Editor?, file: PsiFile?): Boolean {
        if (editor == null || file == null) return false
        val offset = editor.caretModel.offset
        val document = editor.document
        val lineNumber = document.getLineNumber(offset)
        val lineStart = document.getLineStartOffset(lineNumber)
        val lineEnd = document.getLineEndOffset(lineNumber)
        val lineText = document.getText(com.intellij.openapi.util.TextRange(lineStart, lineEnd))

        val match = ANCHOR_PATTERN.find(lineText) ?: return false
        val artifactId = match.groupValues[2]

        val graphService = project.service<ProvenanceGraphService>()
        val producer = graphService.producerForArtifact(artifactId) ?: return false

        val detector = project.service<StalenessDetector>()
        val status = detector.statusFor(artifactId)
        return status.reason != StaleReason.NONE
    }

    override fun invoke(project: Project, editor: Editor?, file: PsiFile?) {
        // Will be wired to PropagationService in M5
    }
}
