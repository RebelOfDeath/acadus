package io.acadus.ui.page

import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.ex.FileEditorManagerEx
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.ui.jcef.JBCefApp
import javax.swing.SwingConstants

/** Where the tabs of the page editors go. */
object PageTabs {

    /** Why this IDE cannot show [editor], or null when it has an embedded browser. [text] is what to edit instead. */
    fun noBrowser(editor: String, text: String): String? =
        if (JBCefApp.isSupported()) null
        else "This IDE cannot show $editor because it has no embedded browser (JCEF). " +
            "Run the IDE with its bundled JetBrains Runtime, or edit $text as text."

    /** Opens [tab] beside its source: in the other half of a split window, else in a new split. EDT. */
    fun openBeside(project: Project, source: VirtualFile, tab: PageVirtualFile) {
        val manager = FileEditorManagerEx.getInstanceEx(project)
        if (!manager.isFileOpen(source)) {
            // Among the sources, also when a page is the tab in use.
            if (manager.currentWindow?.selectedFile is PageVirtualFile) {
                manager.windows.firstOrNull { it.selectedFile !is PageVirtualFile }?.let { manager.currentWindow = it }
            }
            FileEditorManager.getInstance(project).openFile(source, false)
        }
        val current = manager.windows.firstOrNull { it.isFileOpen(source) } ?: manager.currentWindow
        val other = manager.windows.firstOrNull { it !== current }
        if (other != null) {
            manager.currentWindow = other
            manager.openFile(tab, true)
        } else if (current != null) {
            manager.currentWindow = current
            current.split(SwingConstants.VERTICAL, true, tab, true)
        } else {
            manager.openFile(tab, true)
        }
    }
}
