package com.jetbrains.acadus.ui.implementation

import com.intellij.openapi.project.DumbAware
import com.intellij.openapi.project.Project
import com.intellij.openapi.startup.StartupActivity
import git4idea.repo.GitRepository
import git4idea.repo.GitRepositoryChangeListener

/** Watches the project's repository, so a merged implementation branch is offered as "Mark plan implemented". */
class ImplementationStartup : StartupActivity.DumbAware {
    override fun runActivity(project: Project) {
        project.messageBus.connect().subscribe(GitRepository.GIT_REPO_CHANGE, GitRepositoryChangeListener {
            com.intellij.openapi.application.ApplicationManager.getApplication().executeOnPooledThread { ImplementationFlows.offerMerged(project) }
        })
    }
}
