package io.acadus.ui.tikz

import com.intellij.openapi.fileEditor.ex.FileEditorManagerEx
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile
import io.acadus.ui.AcadusNotifications
import io.acadus.ui.page.PageTabs

/** Opens the diagram editor beside the source, or says why it cannot. */
object TikzOpener {

    /** Why the editor cannot be shown here, or null when it can. */
    fun unavailable(): String? = when {
        !TikzPage.isBundled -> TikzPage.NOT_BUNDLED
        else -> PageTabs.noBrowser("the diagram editor", "the picture")
    }

    /** Shows picture [figureIndex] of [source]. EDT. */
    fun open(project: Project, source: VirtualFile, figureIndex: Int) {
        unavailable()?.let {
            AcadusNotifications.tikzError(project, it)
            return
        }
        val manager = FileEditorManagerEx.getInstanceEx(project)
        val existing = manager.openFiles.filterIsInstance<TikzDiagramVirtualFile>().firstOrNull { it.source == source }
        if (existing != null) {
            existing.figureIndex = figureIndex
            manager.openFile(existing, true)
            manager.getEditors(existing).filterIsInstance<TikzDiagramEditor>().forEach {
                if (it.session.figureIndex != figureIndex) it.session.show(figureIndex)
            }
            return
        }
        PageTabs.openBeside(project, source, TikzDiagramVirtualFile(source, figureIndex))
    }
}
