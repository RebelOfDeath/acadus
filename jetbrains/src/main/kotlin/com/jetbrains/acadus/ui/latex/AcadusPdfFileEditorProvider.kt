package com.jetbrains.acadus.ui.latex

import com.intellij.ide.plugins.PluginManagerCore
import com.intellij.openapi.extensions.PluginId
import com.intellij.openapi.fileEditor.FileEditor
import com.intellij.openapi.fileEditor.FileEditorPolicy
import com.intellij.openapi.fileEditor.FileEditorProvider
import com.intellij.openapi.project.DumbAware
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile

/** V6: Open .pdf files with the Acadus viewer instead of the default binary editor. */
class AcadusPdfFileEditorProvider : FileEditorProvider, DumbAware {

    private val marketplacePdfViewer = PluginId.getId("com.firsttimeinforever.intellij.pdf.viewer.intellij-pdf-viewer")

    override fun accept(project: Project, file: VirtualFile): Boolean {
        // Yield to the marketplace PDF Viewer plugin when installed
        if (PluginManagerCore.isPluginInstalled(marketplacePdfViewer)) return false
        return file.extension?.lowercase() == "pdf"
    }

    override fun createEditor(project: Project, file: VirtualFile): FileEditor = AcadusPdfFileEditor(file)

    override fun getEditorTypeId(): String = "acadus-pdf-viewer"

    override fun getPolicy(): FileEditorPolicy = FileEditorPolicy.PLACE_BEFORE_DEFAULT_EDITOR
}
