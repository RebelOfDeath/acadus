package com.jetbrains.acadus.ui.latex

import com.intellij.openapi.fileEditor.FileEditor
import com.intellij.openapi.fileEditor.FileEditorState
import com.intellij.openapi.fileEditor.FileEditorStateLevel
import com.intellij.openapi.util.UserDataHolderBase
import com.intellij.openapi.vfs.VirtualFile
import java.beans.PropertyChangeListener
import java.beans.PropertyChangeSupport
import java.io.File
import javax.swing.JComponent

/** V6: Standalone viewer for .pdf files opened from the Project view. */
class AcadusPdfFileEditor(private val pdfFile: VirtualFile) : UserDataHolderBase(), FileEditor {

    val panel = PdfPreviewPanel()
    private val pcs = PropertyChangeSupport(this)

    init {
        panel.loadPdf(File(pdfFile.path))
    }

    override fun getComponent(): JComponent = panel
    override fun getPreferredFocusedComponent(): JComponent = panel.scrollPane
    override fun getName(): String = "PDF Viewer"
    override fun getState(level: FileEditorStateLevel): FileEditorState = FileEditorState.INSTANCE
    override fun setState(state: FileEditorState) {}
    override fun isModified(): Boolean = false
    override fun isValid(): Boolean = pdfFile.exists()
    override fun addPropertyChangeListener(listener: PropertyChangeListener) { pcs.addPropertyChangeListener(listener) }
    override fun removePropertyChangeListener(listener: PropertyChangeListener) { pcs.removePropertyChangeListener(listener) }
    override fun getFile(): VirtualFile = pdfFile
    override fun dispose() { panel.dispose() }
}
