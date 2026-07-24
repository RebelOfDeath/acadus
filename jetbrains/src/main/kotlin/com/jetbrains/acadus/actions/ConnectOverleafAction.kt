package com.jetbrains.acadus.actions

import com.intellij.icons.AllIcons
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.components.service
import com.jetbrains.acadus.AcadusBundle
import com.jetbrains.acadus.adapters.OverleafSyncAdapter
import com.jetbrains.acadus.settings.AcadusProjectSettings
import com.jetbrains.acadus.settings.OverleafCredentials
import com.jetbrains.acadus.ui.OverleafConnectDialog

/** For already-initialized projects: connect (or reconnect) to an Overleaf project's git remote. */
class ConnectOverleafAction : AnAction(AcadusBundle.message("action.connectOverleaf"), "", AllIcons.Vcs.Clone) {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        val dialog = OverleafConnectDialog(project)
        if (!dialog.showAndGet()) return
        val remoteUrl = dialog.remoteUrl.trim()
        if (remoteUrl.isBlank()) return

        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        ps.overleafRemoteUrl = remoteUrl
        OverleafCredentials.storeToken(remoteUrl, dialog.token().ifBlank { null })
        project.service<OverleafSyncAdapter>().ensureShadowIgnored()
    }
}
