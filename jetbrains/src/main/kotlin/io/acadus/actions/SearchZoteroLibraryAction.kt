package io.acadus.actions

import com.intellij.icons.AllIcons
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import io.acadus.AcadusBundle
import io.acadus.ui.ZoteroSearchDialog

/** Opens a search dialog against the project's connected Zotero library (M03.01). */
class SearchZoteroLibraryAction : AnAction(AcadusBundle.message("action.searchZoteroLibrary"), "", AllIcons.Actions.Search) {

    override fun getActionUpdateThread() = ActionUpdateThread.BGT

    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        ZoteroSearchDialog(project).show()
    }
}
