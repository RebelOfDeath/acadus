package com.jetbrains.acadus.ui

import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.jetbrains.acadus.model.PropagationResult
import com.jetbrains.acadus.model.ProposedRewrite
import com.jetbrains.acadus.settings.AcadusProjectSettings

object RewriteApprovalFlow {

    /**
     * Shows the rewrite approval dialog for each proposed rewrite (must be called on the EDT).
     * Returns counts of approved/skipped rewrites.
     */
    fun run(
        project: Project,
        results: List<PropagationResult>
    ): FlowSummary {
        val failures = results.filter { it.executed.exitCode != 0 }
        val successes = results.filter { it.executed.exitCode == 0 }

        for (failure in failures) {
            AcadusNotifications.notifyRunFailure(
                project,
                failure.producerId,
                failure.executed.exitCode,
                failure.stderrFilePath
            )
        }

        val allRewrites = successes.flatMap { it.proposedRewrites }
        var approved = 0
        var skipped = 0

        for (rewrite in allRewrites) {
            if (rewrite.originalSentence == rewrite.proposedSentence) continue
            val dialog = RewriteApprovalDialog(project, rewrite)
            if (dialog.showAndGet()) {
                if (applyRewrite(project, rewrite)) {
                    approved++
                    // ONB1: mark first approval
                    AcadusProjectSettings.getInstance(project).state.onboardingApproved = true
                } else skipped++
            } else {
                skipped++
            }
        }

        val totalArtifactsUpdated = successes.sumOf { r -> r.updatedArtifacts.count { it.changed } }
        val totalRewriteAttempts = successes.sumOf { it.rewriteAttempts }
        if (successes.isNotEmpty()) {
            AcadusNotifications.notifyRunSuccess(project, successes.size, totalArtifactsUpdated, allRewrites.size, totalRewriteAttempts)
        }

        return FlowSummary(failures.size, approved, skipped)
    }

    /**
     * Applies a single approved rewrite using stored offsets for reliable placement.
     * Returns false if the document changed since the rewrite was proposed.
     */
    internal fun applyRewrite(project: Project, rewrite: ProposedRewrite): Boolean {
        val baseDir = project.guessProjectDir() ?: return false
        val file = baseDir.findFileByRelativePath(rewrite.manuscriptPath) ?: return false
        val document = FileDocumentManager.getInstance().getDocument(file) ?: return false

        // If we have stored offsets, verify the text at those offsets still matches.
        if (rewrite.sentenceStartOffset >= 0 && rewrite.sentenceEndOffset >= 0) {
            val start = rewrite.sentenceStartOffset
            val end = rewrite.sentenceEndOffset
            if (end > document.textLength) {
                AcadusNotifications.notifyRewriteSkipped(project, "document changed since rewrite was proposed")
                return false
            }
            val currentText = document.getText(com.intellij.openapi.util.TextRange(start, end))
            if (currentText != rewrite.originalSentence) {
                AcadusNotifications.notifyRewriteSkipped(project, "sentence changed since rewrite was proposed")
                return false
            }
            WriteCommandAction.runWriteCommandAction(project) {
                document.replaceString(start, end, rewrite.proposedSentence)
            }
            FileDocumentManager.getInstance().saveDocument(document)
            return true
        }

        // Fallback: locate the sentence by exact text match (anchors included, no stripping).
        val text = document.text
        val idx = text.indexOf(rewrite.originalSentence)
        if (idx < 0) {
            AcadusNotifications.notifyRewriteSkipped(project, "sentence not found in document")
            return false
        }
        WriteCommandAction.runWriteCommandAction(project) {
            document.replaceString(idx, idx + rewrite.originalSentence.length, rewrite.proposedSentence)
        }
        FileDocumentManager.getInstance().saveDocument(document)
        return true
    }

    data class FlowSummary(val failures: Int, val approved: Int, val skipped: Int)
}
