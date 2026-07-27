package com.jetbrains.acadus.ui

import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.Messages
import com.intellij.openapi.vfs.VfsUtil
import com.jetbrains.acadus.adapters.OverleafSyncAdapter
import com.jetbrains.acadus.model.OverleafSyncConflict
import com.jetbrains.acadus.model.OverleafSyncResult
import java.io.File

/**
 * Shows the partial-accept review for whatever [OverleafSyncAdapter] couldn't merge automatically
 * (must be called on the EDT). Mirrors [RewriteApprovalFlow]'s per-item approval loop, but reviews
 * all conflicts in one batch via [PartialAcceptDiffPanel] — the same per-hunk review template
 * migration uses — rather than one whole-file accept/reject dialog per conflict.
 */
object OverleafConflictFlow {

    fun run(project: Project, result: OverleafSyncResult) {
        if (!result.success) {
            showError(project, result)
            return
        }
        resolveConflicts(project, result.conflicts)
        showSummary(project, result)
    }

    /** Shows the batched partial-accept review for [conflicts] (must be called on the EDT). */
    fun resolveConflicts(project: Project, conflicts: List<OverleafSyncConflict>) {
        if (conflicts.isEmpty()) return
        val candidates = conflicts.map { DiffCandidate(it.path, it.localContent, it.remoteContent) }
        val dialog = PartialAcceptDiffDialog(project, candidates)
        if (!dialog.showAndGet()) return // Discard = keep everything local; it'll go out on the next push.
        applyResults(project, dialog.results())
    }

    fun showError(project: Project, result: OverleafSyncResult) {
        Messages.showErrorDialog(project, result.error ?: "Unknown error", "Acadus: Overleaf Sync Failed")
    }

    fun showSummary(project: Project, result: OverleafSyncResult) {
        val summary = buildString {
            append("${result.changedFiles.size} file(s) updated from Overleaf.")
            if (result.conflicts.isNotEmpty()) append(" ${result.conflicts.size} conflict(s) reviewed.")
        }
        Messages.showInfoMessage(project, summary, "Acadus: Overleaf Sync")
    }

    private fun applyResults(project: Project, results: Map<String, String?>) {
        val syncRoot = project.service<OverleafSyncAdapter>().syncRootDir() ?: return
        for ((path, content) in results) {
            val target = File(syncRoot, path)
            if (content == null) target.delete()
            else {
                target.parentFile?.mkdirs()
                target.writeText(content)
            }
        }
        VfsUtil.markDirtyAndRefresh(false, true, true, syncRoot)
    }
}
