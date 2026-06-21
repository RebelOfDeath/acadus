package com.jetbrains.acadus.actions

import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.components.service
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.guessProjectDir
import com.jetbrains.acadus.AcadusBundle
import com.jetbrains.acadus.engine.PropagationService
import com.jetbrains.acadus.model.PropagationResult
import com.jetbrains.acadus.model.ProposedRewrite
import com.jetbrains.acadus.ui.RewriteApprovalDialog

class RegenerateAllStaleAction : AnAction(AcadusBundle.message("action.regenerateAll")) {
    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val propagation = project.service<PropagationService>()

        object : Task.Backgroundable(project, AcadusBundle.message("action.regenerateAll"), true) {
            override fun run(indicator: ProgressIndicator) {
                val results = propagation.regenerateAllStale(indicator)
                val allRewrites = results.flatMap { it.proposedRewrites }

                if (allRewrites.isNotEmpty()) {
                    ApplicationManager.getApplication().invokeLater {
                        showRewriteApprovals(allRewrites)
                    }
                }
            }

            private fun showRewriteApprovals(rewrites: List<ProposedRewrite>) {
                for (rewrite in rewrites) {
                    if (rewrite.originalSentence == rewrite.proposedSentence) continue

                    val dialog = RewriteApprovalDialog(project, rewrite)
                    if (dialog.showAndGet()) {
                        applyRewrite(rewrite)
                    }
                }
            }

            private fun applyRewrite(rewrite: ProposedRewrite) {
                val baseDir = project.guessProjectDir() ?: return
                val file = baseDir.findFileByRelativePath(rewrite.binding.manuscriptPath) ?: return
                val document = FileDocumentManager.getInstance().getDocument(file) ?: return
                val text = document.text

                val anchorlessOriginal = rewrite.originalSentence
                    .replace(Regex("""<!--\s*/?acadus:\w+\s*(id=[A-Za-z0-9_]+\s*)?\s*-->"""), "")
                val anchorlessProposed = rewrite.proposedSentence
                    .replace(Regex("""<!--\s*/?acadus:\w+\s*(id=[A-Za-z0-9_]+\s*)?\s*-->"""), "")

                if (anchorlessOriginal == anchorlessProposed) return

                val originalInDoc = text.indexOf(anchorlessOriginal)
                if (originalInDoc < 0) return

                WriteCommandAction.runWriteCommandAction(project) {
                    document.replaceString(
                        originalInDoc,
                        originalInDoc + anchorlessOriginal.length,
                        anchorlessProposed
                    )
                }
            }
        }.queue()
    }
}
