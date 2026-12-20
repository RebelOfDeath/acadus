package com.jetbrains.acadus.ui

import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import javax.swing.JComponent

/** Shared by the setup wizard and [com.jetbrains.acadus.actions.ConnectOverleafAction]. */
class OverleafConnectDialog(project: Project) : DialogWrapper(project, true) {

    private val connectPanel = OverleafConnectPanel()
    val remoteUrl: String get() = connectPanel.normalizedRemoteUrl()

    override fun getHelpId(): String = com.jetbrains.acadus.settings.AcadusWebHelpProvider.TOPIC_OVERLEAF_SYNC

    init {
        title = "Connect to Overleaf"
        init()
    }

    override fun createCenterPanel(): JComponent = connectPanel.component

    fun token(): String = connectPanel.token()
}
