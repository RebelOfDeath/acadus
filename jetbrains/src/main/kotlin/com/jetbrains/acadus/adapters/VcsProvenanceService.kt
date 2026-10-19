package com.jetbrains.acadus.adapters

import com.intellij.openapi.components.Service
import com.intellij.openapi.project.Project
import git4idea.repo.GitRepositoryManager
import java.io.File

@Service(Service.Level.PROJECT)
open class VcsProvenanceService(private val project: Project) {

    /** The seven-character `HEAD`, as `graph.json` fingerprints, staleness, and the overview panel use it. */
    open fun currentCommit(): String? {
        return try {
            val repos = GitRepositoryManager.getInstance(project).repositories
            val repo = repos.firstOrNull() ?: return null
            repo.currentRevision?.take(7)
        } catch (_: Exception) {
            null
        }
    }

    /**
     * The full `HEAD` object id, lower case (40 hex characters, or 64 in a SHA-256 repository), for
     * a run record and its export. Asks the IDE's Git integration first and the `git` command
     * for a project the IDE has no repository for. Null when there is no commit.
     */
    open fun currentCommitFull(): String? {
        val fromIde = try {
            GitRepositoryManager.getInstance(project).repositories.firstOrNull()?.currentRevision
        } catch (_: Exception) {
            null
        }
        return GitHead.normalize(fromIde) ?: unmapped().commit
    }

    /** Whether the project is under git, whether or not it has a commit yet. */
    open fun inGit(): Boolean = hasMappedRepository() || unmapped().inGit

    /** [isDirty], and for a repository the IDE has not mapped, `git status`. */
    open fun isDirtyForRecord(): Boolean = if (hasMappedRepository()) isDirty() else unmapped().dirty

    private fun hasMappedRepository(): Boolean = try {
        GitRepositoryManager.getInstance(project).repositories.isNotEmpty()
    } catch (_: Exception) {
        false
    }

    private fun unmapped(): GitHead.State = project.basePath?.let { GitHead.inspect(File(it)) } ?: GitHead.NOT_IN_GIT

    @Suppress("MemberVisibilityCanBePrivate")
    open fun isDirty(): Boolean {
        return try {
            val repos = GitRepositoryManager.getInstance(project).repositories
            val repo = repos.firstOrNull() ?: return false
            // P6: check both staged and unstaged modifications.
            !repo.stagingAreaHolder.allRecords.isEmpty() ||
                com.intellij.openapi.vcs.changes.ChangeListManager.getInstance(project)
                    .allChanges.isNotEmpty()
        } catch (_: Exception) {
            false
        }
    }
}
