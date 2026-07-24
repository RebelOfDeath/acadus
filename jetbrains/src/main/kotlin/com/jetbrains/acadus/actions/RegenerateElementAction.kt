package com.jetbrains.acadus.actions

import com.intellij.icons.AllIcons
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

class RegenerateElementAction : AnAction(AcadusBundle.message("action.regenerateElement"), "", AllIcons.Actions.Forward) {

    companion object {
        private val FIGURE_COMMENT = Regex("""%\s*acadus:figure\s+id=([A-Za-z0-9_]+)""")
        private val VALUE_MACRO = Regex("""\\acadusvalue\s*\{([A-Za-z0-9_]+)\}""")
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
