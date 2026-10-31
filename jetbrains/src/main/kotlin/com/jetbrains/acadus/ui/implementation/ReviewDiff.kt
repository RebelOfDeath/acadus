package com.jetbrains.acadus.ui.implementation

import com.intellij.diff.DiffContentFactory
import com.intellij.diff.DiffManager
import com.intellij.diff.chains.SimpleDiffRequestChain
import com.intellij.diff.requests.SimpleDiffRequest
import com.intellij.openapi.fileTypes.FileTypeManager
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.implementation.GitWork
import java.io.File

/** Opens the branch of an implementation against its base commit in the IDE's diff viewer. */
object ReviewDiff {

    /** One request per changed file between [baseCommit] and [tip]; the implementation record files are left out. */
    fun requests(project: Project, repo: File, baseCommit: String, tip: String): List<SimpleDiffRequest> {
        val git = GitWork(repo)
        val files = git.changedFiles(baseCommit, tip).filter { !it.startsWith(".acadus/implementations/") }
        val factory = DiffContentFactory.getInstance()
        return files.map { path ->
            val type = FileTypeManager.getInstance().getFileTypeByFileName(File(path).name)
            val before = git.showFile(baseCommit, path).orEmpty()
            val after = git.showFile(tip, path).orEmpty()
            SimpleDiffRequest(path, factory.create(project, before, type), factory.create(project, after, type), "Base ${baseCommit.take(8)}", "Branch ${tip.take(8)}")
        }
    }

    /** Returns false when there is nothing to show. */
    fun show(project: Project, repo: File, baseCommit: String, tip: String): Boolean {
        val requests = requests(project, repo, baseCommit, tip)
        if (requests.isEmpty()) return false
        DiffManager.getInstance().showDiff(project, SimpleDiffRequestChain(requests), com.intellij.diff.DiffDialogHints.DEFAULT)
        return true
    }
}
