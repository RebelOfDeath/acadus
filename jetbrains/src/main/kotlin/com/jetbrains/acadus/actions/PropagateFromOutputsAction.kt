package com.jetbrains.acadus.actions

import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.jetbrains.acadus.engine.PropagationService
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.ui.RewriteApprovalFlow

/**
 * S6: Propagate values from current on-disk outputs without re-running the script.
 * Shown on OUTPUT_DRIFTED artifacts and gutter menus.
 */
class PropagateFromOutputsAction(
    private val producerIdOverride: String? = null
) : AnAction("Propagate from Current Outputs") {

    companion object {
        private val ANCHOR_PATTERN = Regex("""<!--\s*acadus:(figure|value)\s+id=([A-Za-z0-9_]+)\s*-->""")
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return

        val producerId = producerIdOverride ?: run {
            val editor = e.getData(CommonDataKeys.EDITOR) ?: return
            val document = editor.document
            val offset = editor.caretModel.offset
            val lineNum = document.getLineNumber(offset)
            val lineText = document.getText(
                com.intellij.openapi.util.TextRange(
                    document.getLineStartOffset(lineNum),
                    document.getLineEndOffset(lineNum)
                )
            )
            val artifactId = ANCHOR_PATTERN.find(lineText)?.groupValues?.get(2) ?: return
            project.service<ProvenanceGraphService>().producerForArtifact(artifactId)?.id ?: return
        }

        val propagation = project.service<PropagationService>()
        object : Task.Backgroundable(project, "Propagate from Current Outputs", true) {
            override fun run(indicator: ProgressIndicator) {
                val result = propagation.propagateOnly(producerId, indicator)
                ApplicationManager.getApplication().invokeLater {
                    RewriteApprovalFlow.run(project, listOf(result))
                }
            }
        }.queue()
    }
}
