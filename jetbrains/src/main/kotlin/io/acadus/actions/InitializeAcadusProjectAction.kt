package io.acadus.actions

import com.intellij.icons.AllIcons
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.components.service
import com.intellij.openapi.project.guessProjectDir
import io.acadus.adapters.OverleafSyncAdapter
import io.acadus.engine.ProjectScaffolder
import io.acadus.engine.ProvenanceGraphService
import io.acadus.engine.latex.LaTeXPdfSyncService
import io.acadus.settings.AcadusProjectSettings
import io.acadus.settings.OverleafCredentials
import io.acadus.ui.AcadusNotifications
import io.acadus.ui.InitializeProjectDialog
import io.acadus.ui.OverleafConnectDialog
import java.io.File

/** W2: Initialize an existing repository as an Acadus research project. */
class InitializeAcadusProjectAction : AnAction("Initialize Research Project…", "", AllIcons.Actions.New) {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val baseVf = project.guessProjectDir() ?: return
        val baseDir = File(baseVf.path)

        val dialog = InitializeProjectDialog(project, baseDir)
        if (!dialog.showAndGet()) return

        val opts = ProjectScaffolder.ScaffoldOptions(
            createExampleProducer = dialog.createExampleProducer,
            initGitIfAbsent = dialog.initGit,
            appendRequirements = dialog.appendRequirements,
            gitignoreArtifacts = dialog.gitignoreArtifacts,
            paperTemplate = dialog.paperTemplate.id
        )
        val manuscriptRoot = dialog.manuscriptRoot.ifBlank { "paper" }
        val result = ProjectScaffolder.scaffold(baseDir, manuscriptRoot, opts)

        // Apply manuscript root to project settings.
        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        ps.manuscriptRoot = "$manuscriptRoot/"
        ps.paperTemplate = dialog.paperTemplate.id

        if (dialog.connectOverleaf) {
            val overleafDialog = OverleafConnectDialog(project)
            if (overleafDialog.showAndGet() && overleafDialog.remoteUrl.isNotBlank()) {
                ps.overleafRemoteUrl = overleafDialog.remoteUrl.trim()
                OverleafCredentials.storeToken(ps.overleafRemoteUrl, overleafDialog.token().ifBlank { null })
                project.service<OverleafSyncAdapter>().ensureShadowIgnored()
            }
        }

        // Rebuild graph.
        project.service<ProvenanceGraphService>().rebuild()

        // First load of the (re-)initialized manuscript: open it and get a PDF compiling right away.
        project.service<LaTeXPdfSyncService>().openManuscriptAndCompile()

        val summary = buildString {
            if (result.created.isNotEmpty()) append("Created ${result.created.size} item(s). ")
            if (result.skipped.isNotEmpty()) append("Skipped ${result.skipped.size} existing item(s). ")
        }
        AcadusNotifications.notifyRunSuccess(project, 0, result.created.size, 0)

        com.intellij.openapi.ui.Messages.showInfoMessage(project, summary.ifBlank { "Nothing to create." }, "Acadus: Project Initialized")
    }
}
