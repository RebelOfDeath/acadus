package io.acadus.ui

import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import io.acadus.settings.OverleafCredentials
import javax.swing.JComponent

/** Shared by the Initialize action and [io.acadus.actions.ConnectOverleafAction]. */
class OverleafConnectDialog(project: Project) : DialogWrapper(project, true) {

    private val connectPanel = OverleafConnectPanel()
    val remoteUrl: String get() = connectPanel.normalizedRemoteUrl()

    override fun getHelpId(): String = io.acadus.settings.AcadusWebHelpProvider.TOPIC_OVERLEAF_SYNC

    init {
        title = "Connect to Overleaf"
        init()
    }

    override fun createCenterPanel(): JComponent = connectPanel.component

    fun token(): String = connectPanel.token()

    /** Stores the token for this project, and as the account default when the person asked for it. */
    fun storeToken() {
        val token = token().ifBlank { null }
        OverleafCredentials.storeToken(remoteUrl, token)
        if (connectPanel.useTokenForAll && token != null) OverleafCredentials.storeDefaultToken(token)
    }
}
