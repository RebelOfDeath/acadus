package com.jetbrains.acadus.intention

import com.intellij.codeInsight.intention.IntentionAction
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.editor.Editor
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.Project
import com.intellij.psi.PsiFile
import com.jetbrains.acadus.AcadusBundle
import com.jetbrains.acadus.engine.PropagationService
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.StalenessDetector
import com.jetbrains.acadus.model.StaleReason
import com.jetbrains.acadus.ui.RewriteApprovalFlow

class RegenerateIntention : IntentionAction {

    companion object {
        private val FIGURE_COMMENT = Regex("""%\s*acadus:figure\s+id=([A-Za-z0-9_]+)""")
        private val VALUE_MACRO = Regex("""\\acadusvalue\s*\{([A-Za-z0-9_]+)\}""")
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

        val artifactId = FIGURE_COMMENT.find(lineText)?.groupValues?.get(1)
            ?: VALUE_MACRO.find(lineText)?.groupValues?.get(1)
            ?: return false

        val graphService = project.service<ProvenanceGraphService>()
        val producer = graphService.producerForArtifact(artifactId) ?: return false

        val detector = project.service<StalenessDetector>()
        val status = detector.statusFor(artifactId)
        return status.reason != StaleReason.NONE
    }

    override fun invoke(project: Project, editor: Editor?, file: PsiFile?) {
        if (editor == null) return
        val document = editor.document
        val offset = editor.caretModel.offset
        val lineNumber = document.getLineNumber(offset)
        val lineStart = document.getLineStartOffset(lineNumber)
        val lineEnd = document.getLineEndOffset(lineNumber)
        val lineText = document.getText(com.intellij.openapi.util.TextRange(lineStart, lineEnd))

        val artifactId = FIGURE_COMMENT.find(lineText)?.groupValues?.get(1)
            ?: VALUE_MACRO.find(lineText)?.groupValues?.get(1)
            ?: return

        val graphService = project.service<ProvenanceGraphService>()
        val producer = graphService.producerForArtifact(artifactId) ?: return
        val propagation = project.service<PropagationService>()

        object : Task.Backgroundable(project, AcadusBundle.message("action.regenerateElement"), true) {
            override fun run(indicator: ProgressIndicator) {
                val result = propagation.regenerateProducer(producer.id, indicator)
                ApplicationManager.getApplication().invokeLater {
                    RewriteApprovalFlow.run(project, listOf(result))
                }
            }
        }.queue()
    }
}
