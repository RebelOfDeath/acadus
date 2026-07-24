package com.jetbrains.acadus.ui

import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.Messages
import com.intellij.openapi.vfs.LocalFileSystem
import com.jetbrains.acadus.adapters.OverleafSyncAdapter
import com.jetbrains.acadus.model.OverleafSyncConflict
import com.jetbrains.acadus.model.OverleafSyncResult
import java.io.File

/**
 * Shows the conflict dialog for each file [OverleafSyncAdapter] couldn't merge automatically
 * (must be called on the EDT). Mirrors [RewriteApprovalFlow]'s per-item approval loop.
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

    /** Shows the conflict dialog for each entry in [conflicts] (must be called on the EDT). */
    fun resolveConflicts(project: Project, conflicts: List<OverleafSyncConflict>) {
        for (conflict in conflicts) {
            val dialog = OverleafConflictDialog(project, conflict)
            if (dialog.showAndGet()) {
                applyRemote(project, conflict)
            }
            // Cancel = keep local; nothing to do, it'll go out on the next push.
        }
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

    private fun applyRemote(project: Project, conflict: OverleafSyncConflict) {
        val syncRoot = project.service<OverleafSyncAdapter>().syncRootDir() ?: return
        val target = File(syncRoot, conflict.path)
        if (conflict.remoteContent == null) {
            target.delete()
        } else {
            target.parentFile?.mkdirs()
            target.writeText(conflict.remoteContent)
        }
        LocalFileSystem.getInstance().refreshIoFiles(listOf(target))
    }
}
