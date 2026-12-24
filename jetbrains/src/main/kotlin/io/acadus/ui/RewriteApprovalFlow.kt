package io.acadus.ui

import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import io.acadus.model.PropagationResult
import io.acadus.model.ProposedRewrite
import io.acadus.settings.AcadusProjectSettings

object RewriteApprovalFlow {

    /**
     * Shows the rewrite approval dialog for each proposed rewrite (must be called on the EDT).
     * Returns counts of approved/skipped rewrites.
     */
    fun run(
        project: Project,
        results: List<PropagationResult>
    ): FlowSummary {
        val failures = results.filter { !it.executed.succeeded }
        val successes = results.filter { it.executed.succeeded }

        for (failure in failures) {
            AcadusNotifications.notifyRunFailure(project, failure)
        }

        val allRewrites = successes.flatMap { it.proposedRewrites }
        var approved = 0
        var skipped = 0

        val toReview = allRewrites.filter { it.originalSentence != it.proposedSentence }
        for ((i, rewrite) in toReview.withIndex()) {
            val dialog = RewriteApprovalDialog(project, rewrite, i + 1, toReview.size)
            if (dialog.showAndGet()) {
                if (applyRewrite(project, rewrite)) {
                    approved++
                    // ONB1: mark first approval
                    AcadusProjectSettings.getInstance(project).state.onboardingApproved = true
                } else skipped++
            } else {
                skipped++
                if (dialog.rejectAll) {
                    skipped += toReview.size - i - 1
                    break
                }
            }
        }

        val totalArtifactsUpdated = successes.sumOf { r -> r.updatedArtifacts.count { it.changed } }
        val totalRewriteAttempts = successes.sumOf { it.rewriteAttempts }
        val totalRewriteFailures = successes.sumOf { it.rewriteFailures }
        if (successes.isNotEmpty()) {
            AcadusNotifications.notifyRunSuccess(
                project, successes.size, totalArtifactsUpdated, toReview.size, totalRewriteAttempts,
                approvedCount = approved, rewriteFailures = totalRewriteFailures
            )
            TextRuleAfterRun.check(project)
        }

        return FlowSummary(failures.size, approved, skipped)
    }

    /**
     * Applies a single approved rewrite using stored offsets for reliable placement.
     * Returns false if the document changed since the rewrite was proposed.
     */
    internal fun applyRewrite(project: Project, rewrite: ProposedRewrite): Boolean {
        val skipReason = tryApplyRewrite(project, rewrite) ?: return true
        AcadusNotifications.notifyRewriteSkipped(project, skipReason)
        return false
    }

    /**
     * Writes [replacement] (the proposed passage unless the caller edited it) over the rewrite's
     * original passage, and must be called on the EDT. Returns null on success, else why the
     * rewrite was skipped. Shared by the approval dialog and the MCP `acadus_apply_rewrite` tool.
     */
    internal fun tryApplyRewrite(
        project: Project,
        rewrite: ProposedRewrite,
        replacement: String = rewrite.proposedSentence
    ): String? {
        val baseDir = project.guessProjectDir() ?: return "project directory not found"
        val file = baseDir.findFileByRelativePath(rewrite.manuscriptPath) ?: return "${rewrite.manuscriptPath} not found"
        val document = FileDocumentManager.getInstance().getDocument(file) ?: return "${rewrite.manuscriptPath} is not a text file"

        // If we have stored offsets, verify the text at those offsets still matches.
        if (rewrite.sentenceStartOffset >= 0 && rewrite.sentenceEndOffset >= 0) {
            val start = rewrite.sentenceStartOffset
            val end = rewrite.sentenceEndOffset
            if (end > document.textLength) return "document changed since rewrite was proposed"
            val currentText = document.getText(com.intellij.openapi.util.TextRange(start, end))
            if (currentText != rewrite.originalSentence) return "sentence changed since rewrite was proposed"
            WriteCommandAction.runWriteCommandAction(project) {
                document.replaceString(start, end, replacement)
            }
            FileDocumentManager.getInstance().saveDocument(document)
            return null
        }

        // Fallback: locate the sentence by exact text match (anchors included, no stripping).
        val idx = document.text.indexOf(rewrite.originalSentence)
        if (idx < 0) return "sentence not found in document"
        WriteCommandAction.runWriteCommandAction(project) {
            document.replaceString(idx, idx + rewrite.originalSentence.length, replacement)
        }
        FileDocumentManager.getInstance().saveDocument(document)
        return null
    }

    data class FlowSummary(val failures: Int, val approved: Int, val skipped: Int)
}
