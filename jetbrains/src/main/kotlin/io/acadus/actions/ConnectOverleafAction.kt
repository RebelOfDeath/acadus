package io.acadus.actions

import com.intellij.icons.AllIcons
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.ui.Messages
import io.acadus.AcadusBundle
import io.acadus.adapters.OverleafSyncAdapter
import io.acadus.engine.setup.SetupService
import io.acadus.settings.AcadusProjectSettings
import io.acadus.ui.OverleafConnectDialog
import java.io.File

/** Connect (or reconnect) to an Overleaf project's git remote. The project need not be an Acadus project. */
class ConnectOverleafAction : AnAction(AcadusBundle.message("action.connectOverleaf"), "", AllIcons.Vcs.Clone) {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        if (!useFoundManuscript(project)) return
        val dialog = OverleafConnectDialog(project)
        if (!dialog.showAndGet()) return
        val remoteUrl = dialog.remoteUrl.trim()
        if (remoteUrl.isBlank()) return

        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        ps.overleafRemoteUrl = remoteUrl
        dialog.storeToken()
        project.service<OverleafSyncAdapter>().ensureShadowIgnored()
    }

    /**
     * When the manuscript folder of the settings does not exist, take the one that holds the root document, so
     * the sync works in a project that is no Acadus project. When that is the project folder itself, everything
     * in it would go to Overleaf, so the person decides. False when they decline.
     */
    private fun useFoundManuscript(project: Project): Boolean {
        val base = project.guessProjectDir()?.path ?: return true
        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        if (File(base, ps.manuscriptRoot.ifBlank { "paper/" }).isDirectory) return true
        val found = SetupService.getInstance(project).findManuscript() ?: return true
        if (found.root == ".") {
            val answer = Messages.showOkCancelDialog(
                project, AcadusBundle.message("setup.overleaf.all.text", found.document), AcadusBundle.message("setup.overleaf.all.title"),
                AcadusBundle.message("setup.overleaf.all.ok"), Messages.getCancelButton(), Messages.getWarningIcon()
            )
            if (answer != Messages.OK) return false
        }
        ps.manuscriptRoot = "${found.root}/"
        return true
    }
}
