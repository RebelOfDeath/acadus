package com.jetbrains.acadus.actions

import com.intellij.icons.AllIcons
import com.intellij.ide.BrowserUtil
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.project.DumbAwareAction
import com.jetbrains.acadus.settings.AcadusWebHelpProvider

/**
 * Opens the Acadus documentation site: the home page, or the page for [topic] when one is
 * given (the tool window passes the open tab's topic). In the Help menu, the Acadus menu,
 * and the tool window toolbar, since F1 alone was too hidden to find.
 */
class OpenAcadusDocsAction(private val topic: String = AcadusWebHelpProvider.TOPIC_HOME) :
    DumbAwareAction("Acadus Documentation", "Open the Acadus documentation in the browser", AllIcons.Actions.Help) {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun actionPerformed(e: AnActionEvent) {
        BrowserUtil.browse(AcadusWebHelpProvider.urlFor(topic))
    }
}
