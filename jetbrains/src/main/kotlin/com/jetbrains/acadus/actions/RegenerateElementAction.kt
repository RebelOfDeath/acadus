package com.jetbrains.acadus.actions

import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.jetbrains.acadus.AcadusBundle
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.PropagationService
import com.jetbrains.acadus.ui.RewriteApprovalFlow

class RegenerateElementAction : AnAction(AcadusBundle.message("action.regenerateElement")) {

    companion object {
        private val ANCHOR_PATTERN = Regex("""<!--\s*acadus:(figure|value)\s+id=([A-Za-z0-9_]+)\s*-->""")
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val editor = e.getData(CommonDataKeys.EDITOR) ?: return

        val offset = editor.caretModel.offset
        val document = editor.document
        val lineNumber = document.getLineNumber(offset)
        val lineStart = document.getLineStartOffset(lineNumber)
        val lineEnd = document.getLineEndOffset(lineNumber)
        val lineText = document.getText(com.intellij.openapi.util.TextRange(lineStart, lineEnd))

        val match = ANCHOR_PATTERN.find(lineText) ?: return
        val artifactId = match.groupValues[2]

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
