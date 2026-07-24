package com.jetbrains.acadus.ui

import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.ui.dsl.builder.bindText
import com.intellij.ui.dsl.builder.panel
import javax.swing.JComponent
import javax.swing.JPasswordField

/** Shared by the setup wizard and [com.jetbrains.acadus.actions.ConnectOverleafAction]. */
class OverleafConnectDialog(project: Project) : DialogWrapper(project, true) {

    var remoteUrl: String = ""
    private val tokenField = JPasswordField(30)

    init {
        title = "Connect to Overleaf"
        init()
    }

    override fun createCenterPanel(): JComponent = panel {
        row("Overleaf git URL:") {
            textField().bindText(::remoteUrl)
                .comment("From the Overleaf project menu → Git, e.g. https://git.overleaf.com/6512abcburner")
        }
        row("Git token:") {
            cell(tokenField)
                .comment("Overleaf's token-based git authentication. Stored in the system keychain, never written to a project file.")
        }
    }

    fun token(): String = String(tokenField.password).trim()
}
