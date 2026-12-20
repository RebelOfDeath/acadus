package com.jetbrains.acadus.actions

import com.intellij.icons.AllIcons
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.jetbrains.acadus.AcadusBundle
import com.jetbrains.acadus.ui.SkillRegistryDialog

/** Opens the Skill Registry (curated Claude Code skills) so the user can browse and install them. */
class OpenSkillRegistryAction : AnAction(AcadusBundle.message("action.openSkillRegistry"), "", AllIcons.Actions.ListFiles) {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        SkillRegistryDialog(project).show()
    }
}
