package com.jetbrains.acadus.actions

import com.intellij.icons.AllIcons
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.jetbrains.acadus.ui.AboutAcadusDialog

/** Shows what Acadus is and where to report issues or contribute. See [AboutAcadusDialog]. */
class AboutAcadusAction : AnAction("About Acadus…", "", AllIcons.Actions.Help) {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        AboutAcadusDialog(project).show()
    }
}
