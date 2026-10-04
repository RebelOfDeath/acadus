package com.jetbrains.acadus.actions

import com.intellij.icons.AllIcons
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.ui.Messages
import com.jetbrains.acadus.engine.PaperTemplate
import com.jetbrains.acadus.engine.TemplateMigrationService
import com.jetbrains.acadus.settings.AcadusProjectSettings
import com.jetbrains.acadus.ui.TemplateMigrationDialog
import com.jetbrains.acadus.ui.TemplateMigrationReviewDialog
import java.io.File

/**
 * Migrates the manuscript to a different bundled [PaperTemplate] — e.g. resubmitting to a
 * different venue after a rejection. Never touches the real manuscript until the user reviews and
 * approves a diff; see [TemplateMigrationService].
 */
class MigrateTemplateAction : AnAction("Change Paper Template…", "", AllIcons.Actions.Refresh) {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val baseVf = project.guessProjectDir() ?: return
        val baseDir = File(baseVf.path)

        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        val manuscriptRoot = ps.manuscriptRoot.ifBlank { "paper/" }.trimEnd('/')
        val fromTemplate = PaperTemplate.fromId(AcadusProjectSettings.getInstance(project).paperTemplate())

        val service = project.service<TemplateMigrationService>()
        val gitStatus = service.checkGitStatus(baseDir)
        if (gitStatus.isRepo && !gitStatus.isClean) {
            val proceed = Messages.showYesNoDialog(
                project,
                "You have ${gitStatus.changedFiles.size} uncommitted change(s). Template migration lets " +
                    "Claude Code edit a throwaway copy of the manuscript, but applying the result overwrites " +
                    "the real files — commit your work first so it stays easy to review/revert.\n\n" +
                    "Proceed without committing?",
                "Acadus: Uncommitted Changes",
                "Proceed Anyway",
                "Cancel",
                Messages.getWarningIcon()
            )
            if (proceed != Messages.YES) return
        }

        val pickDialog = TemplateMigrationDialog(project, fromTemplate)
        if (!pickDialog.showAndGet()) return
        val toTemplate = pickDialog.targetTemplate

        object : Task.Backgroundable(project, "Preparing template migration…", true) {
            override fun run(indicator: ProgressIndicator) {
                val result = service.prepareMigration(baseDir, manuscriptRoot, fromTemplate, toTemplate, indicator)
                ApplicationManager.getApplication().invokeLater {
                    result.fold(
                        onSuccess = { preview ->
                            val reviewDialog = TemplateMigrationReviewDialog(
                                project, preview, service.contentCandidates(preview), service.infraChanges(preview)
                            )
                            if (reviewDialog.showAndGet()) {
                                service.applyPartial(baseDir, preview, reviewDialog.results(), toTemplate)
                                Messages.showInfoMessage(
                                    project,
                                    "Migrated to ${toTemplate.displayName}. Recompiling now.",
                                    "Acadus: Template Migration Applied"
                                )
                            } else {
                                service.discardMigration(preview)
                            }
                        },
                        onFailure = { error ->
                            Messages.showErrorDialog(
                                project, error.message ?: "Unknown error", "Acadus: Template Migration Failed"
                            )
                        }
                    )
                }
            }
        }.queue()
    }
}
