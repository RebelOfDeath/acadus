package io.acadus.actions

import com.intellij.icons.AllIcons
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.ui.Messages
import com.intellij.openapi.wm.ToolWindowManager
import io.acadus.AcadusBundle
import io.acadus.adapters.exp.AcadusExpCli
import io.acadus.adapters.exp.AcadusExpInstaller
import io.acadus.engine.AcadusProjectDetector
import io.acadus.engine.ProjectScaffolder
import io.acadus.engine.ProvenanceGraphService
import java.io.File

/**
 * Experiments need acadus-exp and a manifest that names the scripts. This installs the first when it is missing
 * (after a question), writes the second without a manuscript, and shows the Experiments tab. TypeScript:
 * `setUpExperiments`.
 */
class SetUpExperimentsAction : AnAction(AcadusBundle.message("action.setUpExperiments"), "", AllIcons.Actions.Execute) {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabled = e.project?.basePath != null
    }

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        if (AcadusExpCli.resolve(project) != null) return finish(project)
        val title = AcadusBundle.message("setup.experiments.install.title")
        val uv = AcadusExpInstaller.findUv()
        if (uv == null) {
            Messages.showInfoMessage(project, AcadusBundle.message("setup.experiments.install.noUv", AcadusExpCli.INSTALL_COMMAND), title)
            return
        }
        val answer = Messages.showOkCancelDialog(
            project, AcadusBundle.message("setup.experiments.install.text", AcadusExpCli.INSTALL_COMMAND), title,
            AcadusBundle.message("setup.experiments.install.ok"), Messages.getCancelButton(), null
        )
        if (answer != Messages.OK) return
        AcadusExpInstaller.installInBackground(project, uv) { outcome ->
            if (outcome.ok) ApplicationManager.getApplication().invokeLater({ finish(project) }, project.disposed)
        }
    }

    private fun finish(project: Project) {
        prepare(project)
        val toolWindow = ToolWindowManager.getInstance(project).getToolWindow("Acadus") ?: return
        toolWindow.show {
            toolWindow.contentManager.findContent("Experiments")?.let { toolWindow.contentManager.setSelectedContent(it) }
        }
    }

    companion object {
        /** Writes the manifest when the project has none. A manuscript is not created and no setting is changed. */
        internal fun prepare(project: Project) {
            if (AcadusProjectDetector.hasManifest(project)) return
            val base = project.guessProjectDir()?.path ?: return
            ProjectScaffolder.scaffold(File(base), "paper", ProjectScaffolder.ScaffoldOptions(manuscript = false))
            project.service<ProvenanceGraphService>().rebuild()
        }
    }
}
