package io.acadus.ui.tikz

import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.ex.FileEditorManagerEx
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.ui.jcef.JBCefApp
import io.acadus.ui.AcadusNotifications
import javax.swing.SwingConstants

/** Opens the diagram editor beside the source, or says why it cannot. */
object TikzOpener {

    /** Why the editor cannot be shown here, or null when it can. */
    fun unavailable(): String? = when {
        !TikzPage.isBundled -> TikzPage.NOT_BUNDLED
        !JBCefApp.isSupported() ->
            "This IDE cannot show the diagram editor because it has no embedded browser (JCEF). " +
                "Run the IDE with its bundled JetBrains Runtime, or edit the picture as text."
        else -> null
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
        if (!manager.isFileOpen(source)) FileEditorManager.getInstance(project).openFile(source, false)
        val diagram = TikzDiagramVirtualFile(source, figureIndex)
        val current = manager.currentWindow
        val other = manager.windows.firstOrNull { it !== current }
        if (other != null) {
            manager.currentWindow = other
            manager.openFile(diagram, true)
        } else if (current != null) {
            current.split(SwingConstants.VERTICAL, true, diagram, true)
        } else {
            manager.openFile(diagram, true)
        }
    }
}
