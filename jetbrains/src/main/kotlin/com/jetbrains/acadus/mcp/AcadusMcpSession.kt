package com.jetbrains.acadus.mcp

import com.intellij.openapi.components.Service
import com.intellij.openapi.project.Project
import com.intellij.openapi.components.service
import com.jetbrains.acadus.engine.PaperTemplate
import com.jetbrains.acadus.engine.TemplateMigrationService
import com.jetbrains.acadus.model.OverleafSyncConflict
import com.jetbrains.acadus.model.ProposedRewrite
import java.util.concurrent.atomic.AtomicInteger

/**
 * State that the UI keeps inside a modal dialog between "propose" and "apply" (rewrite approval,
 * Overleaf conflict review, template migration review), held here instead so an agent can make
 * those decisions across separate MCP calls. In memory only: it does not survive an IDE restart,
 * and nothing in it is needed for correctness once the decision is made.
 */
@Service(Service.Level.PROJECT)
class AcadusMcpSession {

    data class PendingMigration(
        val preview: TemplateMigrationService.MigrationPreview,
        val from: PaperTemplate,
        val to: PaperTemplate
    )

    private val nextRewriteId = AtomicInteger(1)
    private val rewrites = LinkedHashMap<String, ProposedRewrite>()
    private val overleafConflicts = LinkedHashMap<String, OverleafSyncConflict>()

    @Volatile
    var migration: PendingMigration? = null

    /** Stores rewrites that actually change the text and returns them keyed by their new ids. */
    @Synchronized
    fun addRewrites(proposed: List<ProposedRewrite>): Map<String, ProposedRewrite> =
        proposed.filter { it.originalSentence != it.proposedSentence }
            .associateBy { "rw${nextRewriteId.getAndIncrement()}" }
            .also { rewrites.putAll(it) }

    @Synchronized
    fun pendingRewrites(): Map<String, ProposedRewrite> = LinkedHashMap(rewrites)

    @Synchronized
    fun rewrite(id: String): ProposedRewrite? = rewrites[id]

    @Synchronized
    fun removeRewrite(id: String): ProposedRewrite? = rewrites.remove(id)

    @Synchronized
    fun clearRewrites(): Int = rewrites.size.also { rewrites.clear() }

    /** Replaces the outstanding Overleaf conflicts with those from the latest pull or push. */
    @Synchronized
    fun setOverleafConflicts(conflicts: List<OverleafSyncConflict>) {
        overleafConflicts.clear()
        conflicts.forEach { overleafConflicts[it.path] = it }
    }

    @Synchronized
    fun overleafConflicts(): Map<String, OverleafSyncConflict> = LinkedHashMap(overleafConflicts)

    @Synchronized
    fun removeOverleafConflict(path: String) {
        overleafConflicts.remove(path)
    }

    companion object {
        fun getInstance(project: Project): AcadusMcpSession = project.service()
    }
}
