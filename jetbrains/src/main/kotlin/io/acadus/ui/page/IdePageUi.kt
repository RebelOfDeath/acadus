package io.acadus.ui.page

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.command.undo.UndoManager
import com.intellij.openapi.fileChooser.FileChooser
import com.intellij.openapi.fileChooser.FileChooserDescriptor
import com.intellij.openapi.fileChooser.FileChooserFactory
import com.intellij.openapi.fileChooser.FileSaverDescriptor
import com.intellij.openapi.fileEditor.FileEditor
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.OpenFileDescriptor
import com.intellij.openapi.fileEditor.ex.FileEditorManagerEx
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VirtualFile
import java.nio.file.Path

/** The dialogs and the source editor for a page in the editor tab [tab]. */
abstract class IdePageUi(protected val project: Project, private val tab: FileEditor, private val view: EditorPageView) : PageHostUi {

    protected abstract val pickTitle: String

    protected fun <T> onEdt(compute: () -> T): T {
        var result: T? = null
        ApplicationManager.getApplication().invokeAndWait { result = compute() }
        @Suppress("UNCHECKED_CAST")
        return result as T
    }

    override fun pickImages(folder: Path): List<Path> = onEdt {
        val descriptor = FileChooserDescriptor(true, false, false, false, false, true)
            .withTitle(pickTitle)
            .withFileFilter { it.extension?.lowercase() in IMAGE_EXTENSIONS }
        FileChooser.chooseFiles(descriptor, project, LocalFileSystem.getInstance().findFileByNioFile(folder))
            .mapNotNull { it.fileSystem.getNioPath(it) }
    }

    protected fun chooseTarget(title: String, folder: Path, name: String, extension: String): Path? = onEdt {
        val descriptor = FileSaverDescriptor(title, "", extension)
        val saver = FileChooserFactory.getInstance().createSaveFileDialog(descriptor, project)
        saver.save(LocalFileSystem.getInstance().findFileByNioFile(folder), name)?.file?.toPath()
    }

    override fun textFocus(field: Boolean) {
        view.typing = field
    }

    override fun openSource(file: VirtualFile, from: Int?, to: Int?) {
        val manager = FileEditorManagerEx.getInstanceEx(project)
        manager.windows.firstOrNull { it.isFileOpen(file) }?.let { manager.currentWindow = it }
        val editor = manager.openTextEditor(OpenFileDescriptor(project, file, from ?: -1), true) ?: return
        if (from != null && to != null && to > from) editor.selectionModel.setSelection(from, to)
    }

    override fun history(redo: Boolean) {
        val undo = UndoManager.getInstance(project)
        if (redo) {
            if (undo.isRedoAvailable(tab)) undo.redo(tab)
        } else if (undo.isUndoAvailable(tab)) {
            undo.undo(tab)
        }
    }

    override fun close() {
        tab.file?.let { FileEditorManager.getInstance(project).closeFile(it) }
    }

    private companion object {
        val IMAGE_EXTENSIONS = setOf("png", "jpg", "jpeg", "pdf", "svg")
    }
}
