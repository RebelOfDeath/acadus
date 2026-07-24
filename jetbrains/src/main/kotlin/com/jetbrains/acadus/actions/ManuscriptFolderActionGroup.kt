package com.jetbrains.acadus.actions

import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.CommonDataKeys
import com.intellij.openapi.actionSystem.DefaultActionGroup
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile
import com.jetbrains.acadus.settings.AcadusProjectSettings

/**
 * Project View right-click: shows the "Acadus" submenu only when the selected node is the
 * manuscript root folder itself (e.g. "paper/"), so the list of manuscript-level actions
 * (Overleaf sync, regenerate, citation checking) doesn't clutter every folder's context menu.
 */
class ManuscriptFolderActionGroup : DefaultActionGroup() {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun update(e: AnActionEvent) {
        val project = e.project
        val vf = e.getData(CommonDataKeys.VIRTUAL_FILE)
        e.presentation.isEnabledAndVisible = project != null && vf != null && vf.isDirectory && isManuscriptRoot(project, vf)
    }

    private fun isManuscriptRoot(project: Project, vf: VirtualFile): Boolean {
        val basePath = project.basePath ?: return false
        val manuscriptRoot = AcadusProjectSettings.getInstance(project).state.manuscriptRoot.ifBlank { "paper/" }.trim('/')
        if (manuscriptRoot.isBlank()) return false
        val relPath = vf.path.removePrefix(basePath).removePrefix("/")
        return relPath == manuscriptRoot
    }
}
