package io.acadus.ui

import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.Messages
import io.acadus.adapters.OverleafSyncAdapter
import io.acadus.model.OverleafSyncConflict
import io.acadus.model.OverleafSyncResult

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

    /**
     * Resolves [conflicts] (must be called on the EDT). A binary file is never shown as text: the user keeps the
     * local file or takes the Overleaf one as a whole, and a file left undecided stays a conflict, with both
     * versions on disk, until a later pull. Text files go to the batched partial-accept review.
     */
    fun resolveConflicts(project: Project, conflicts: List<OverleafSyncConflict>) {
        if (conflicts.isEmpty()) return
        val adapter = project.service<OverleafSyncAdapter>()
        val choices = LinkedHashMap<String, Boolean>()
        for (conflict in conflicts.filter { it.binary }) {
            val choice = Messages.showDialog(
                project,
                "${conflict.path} is a binary file that changed here and on Overleaf.\n" +
                    "Local: ${describeSize(conflict.localSize)}. Overleaf: ${describeSize(conflict.remoteSize)}.\n" +
                    (conflict.remoteCopy?.let { "The Overleaf file is also saved as $it until you decide." } ?: ""),
                "Acadus: Overleaf Conflict in a Binary File",
                arrayOf("Keep My Version", "Take the Overleaf Version", "Decide Later"),
                0,
                Messages.getQuestionIcon()
            )
            when (choice) {
                0 -> choices[conflict.path] = false
                1 -> choices[conflict.path] = true
                else -> break
            }
        }
        if (choices.isNotEmpty()) adapter.resolveBinaryConflicts(choices)
        val text = conflicts.filter { !it.binary }
        if (text.isEmpty()) return
        val candidates = text.map { DiffCandidate(it.path, it.localContent, it.remoteContent) }
        val dialog = PartialAcceptDiffDialog(project, candidates)
        if (!dialog.showAndGet()) return // Discard = keep everything local; it'll go out on the next push.
        adapter.applyConflictResolutions(dialog.results())
    }

    private fun describeSize(size: Long?): String = if (size == null) "no file" else "$size bytes"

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
}
