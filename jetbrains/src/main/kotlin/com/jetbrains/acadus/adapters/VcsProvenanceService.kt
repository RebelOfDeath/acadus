package com.jetbrains.acadus.adapters

import com.intellij.openapi.components.Service
import com.intellij.openapi.project.Project
import git4idea.repo.GitRepositoryManager

@Service(Service.Level.PROJECT)
open class VcsProvenanceService(private val project: Project) {

    open fun currentCommit(): String? {
        return try {
            val repos = GitRepositoryManager.getInstance(project).repositories
            val repo = repos.firstOrNull() ?: return null
            repo.currentRevision?.take(7)
        } catch (_: Exception) {
            null
        }
    }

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
