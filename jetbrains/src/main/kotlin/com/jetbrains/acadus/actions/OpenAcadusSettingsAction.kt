package com.jetbrains.acadus.actions

import com.intellij.icons.AllIcons
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.options.ShowSettingsUtil
import com.jetbrains.acadus.AcadusBundle
import com.jetbrains.acadus.settings.AcadusConfigurable

/** Shortcut from the tool window toolbar straight into Settings > Tools > Acadus. */
class OpenAcadusSettingsAction : AnAction(AcadusBundle.message("action.openSettings"), "", AllIcons.General.Settings) {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        ShowSettingsUtil.getInstance().showSettingsDialog(project, AcadusConfigurable::class.java)
    }
}
