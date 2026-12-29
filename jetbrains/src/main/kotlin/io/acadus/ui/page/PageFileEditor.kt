package io.acadus.ui.page

import com.intellij.openapi.command.undo.DocumentReference
import com.intellij.openapi.command.undo.DocumentReferenceManager
import com.intellij.openapi.command.undo.DocumentReferenceProvider
import com.intellij.openapi.editor.Document
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileEditor.FileEditor
import com.intellij.openapi.fileEditor.FileEditorState
import com.intellij.openapi.util.UserDataHolderBase
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.testFramework.LightVirtualFile
import java.beans.PropertyChangeListener
import javax.swing.JComponent

/** The editor-tab "file" of a page that edits [source]. Not on disk, so never restored on reopen. */
abstract class PageVirtualFile(val source: VirtualFile, kind: String) : LightVirtualFile("${source.name} ($kind)") {
    init {
        isWritable = false
    }
}

/**
 * An editor tab that shows an [EditorPage] for the document of another file. As a [DocumentReferenceProvider] the tab
 * makes the IDE's Undo and Redo act on that document.
 */
abstract class PageFileEditor(private val tab: PageVirtualFile, page: EditorPage, canvasKeys: List<Pair<String, List<Int>>>, richText: Boolean = false) :
    UserDataHolderBase(), FileEditor, DocumentReferenceProvider {

    protected val document: Document = requireNotNull(FileDocumentManager.getInstance().getDocument(tab.source)) {
        "${tab.source.name} is not a text file"
    }
    protected val view = EditorPageView(page, tab.source.name, canvasKeys, this, richText)

    override fun getDocumentReferences(): Collection<DocumentReference> =
        listOf(DocumentReferenceManager.getInstance().create(document))

    override fun getComponent(): JComponent = view.component
    override fun getPreferredFocusedComponent(): JComponent = view.focusedComponent
    override fun setState(state: FileEditorState) {}
    override fun isModified(): Boolean = false
    override fun isValid(): Boolean = tab.source.isValid
    override fun addPropertyChangeListener(listener: PropertyChangeListener) {}
    override fun removePropertyChangeListener(listener: PropertyChangeListener) {}
    override fun getFile(): VirtualFile = tab

    override fun dispose() {}
}
