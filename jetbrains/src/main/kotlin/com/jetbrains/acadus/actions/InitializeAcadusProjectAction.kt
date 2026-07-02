package com.jetbrains.acadus.actions

import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.components.service
import com.intellij.openapi.project.guessProjectDir
import com.jetbrains.acadus.engine.ProjectScaffolder
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.settings.AcadusProjectSettings
import com.jetbrains.acadus.ui.AcadusNotifications
import com.jetbrains.acadus.ui.InitializeProjectDialog
import java.io.File

/** W2: Initialize an existing repository as an Acadus research project. */
class InitializeAcadusProjectAction : AnAction("Initialize Research Project…") {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val baseVf = project.guessProjectDir() ?: return
        val baseDir = File(baseVf.path)

        val dialog = InitializeProjectDialog(project, baseDir)
        if (!dialog.showAndGet()) return

        val opts = ProjectScaffolder.ScaffoldOptions(
            manuscriptFormat = dialog.format,
            createExampleProducer = dialog.createExampleProducer,
            initGitIfAbsent = dialog.initGit,
            appendRequirements = dialog.appendRequirements,
            gitignoreArtifacts = dialog.gitignoreArtifacts
        )
        val manuscriptRoot = dialog.manuscriptRoot.ifBlank { "paper" }
        val result = ProjectScaffolder.scaffold(baseDir, manuscriptRoot, opts)

        // Apply manuscript root to project settings.
        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        ps.manuscriptRoot = "$manuscriptRoot/"

        // Rebuild graph.
        project.service<ProvenanceGraphService>().rebuild()

        val summary = buildString {
            if (result.created.isNotEmpty()) append("Created ${result.created.size} item(s). ")
            if (result.skipped.isNotEmpty()) append("Skipped ${result.skipped.size} existing item(s). ")
        }
        AcadusNotifications.notifyRunSuccess(project, 0, result.created.size, 0)

        com.intellij.openapi.ui.Messages.showInfoMessage(project, summary.ifBlank { "Nothing to create." }, "Acadus: Project Initialized")
    }
}
