package com.jetbrains.acadus.ui.latex

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.fileEditor.FileEditor
import com.intellij.openapi.fileEditor.FileEditorState
import com.intellij.openapi.fileEditor.FileEditorStateLevel
import com.intellij.openapi.project.Project
import com.intellij.openapi.util.UserDataHolderBase
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.vfs.VirtualFileManager
import com.intellij.openapi.vfs.newvfs.BulkFileListener
import com.intellij.openapi.vfs.newvfs.events.VFileEvent
import com.intellij.openapi.ui.popup.Balloon
import com.intellij.ui.GotItTooltip
import com.jetbrains.acadus.engine.AcadusEvents
import java.awt.Point as AwtPoint
import com.jetbrains.acadus.engine.latex.LaTeXPdfSyncService
import com.jetbrains.acadus.engine.latex.LaTeXProjectService
import java.beans.PropertyChangeListener
import java.beans.PropertyChangeSupport
import java.io.File
import javax.swing.JComponent

class AcadusPdfPreviewEditor(
    private val project: Project,
    private val texFile: VirtualFile
) : UserDataHolderBase(), FileEditor {

    val panel = PdfPreviewPanel()
    private val pcs = PropertyChangeSupport(this)
    private var resolvedPdfFile: File? = null

    init {
        resolvePdfAndLoad()
        subscribeToVfsChanges()
        subscribeToAcadusEvents()
    }

    // --- V4/V5 pass-throughs ---

    fun scrollTo(page: Int, yPt: Double, highlight: Boolean) {
        ApplicationManager.getApplication().invokeLater { panel.scrollTo(page, yPt, highlight) }
    }

    fun addClickListener(listener: ClickListener) {
        panel.clickListener = listener
    }

    // --- FileEditor implementation ---

    override fun getPreferredFocusedComponent(): JComponent = panel.scrollPane

    override fun getName(): String = "PDF Preview"

    override fun getState(level: FileEditorStateLevel): FileEditorState = FileEditorState.INSTANCE

    override fun setState(state: FileEditorState) {}

    override fun isModified(): Boolean = false

    override fun isValid(): Boolean = resolvedPdfFile?.exists() == true

    override fun addPropertyChangeListener(listener: PropertyChangeListener) {
        pcs.addPropertyChangeListener(listener)
    }

    override fun removePropertyChangeListener(listener: PropertyChangeListener) {
        pcs.removePropertyChangeListener(listener)
    }

    override fun getFile(): VirtualFile = texFile

    override fun dispose() {
        panel.dispose()
    }

    // ONB2: show the preview Got It tooltip the first time this editor opens
    private var previewTooltipShown = false

    override fun getComponent(): JComponent {
        if (!previewTooltipShown) {
            previewTooltipShown = true
            ApplicationManager.getApplication().invokeLater {
                GotItTooltip("acadus.gotit.latexpreview",
                    "Double-click the PDF to jump to the source line. The caret follows into the PDF automatically.")
                    .show(panel.scrollPane) { _, _ -> AwtPoint(panel.scrollPane.width / 2, 0) }
            }
        }
        return panel
    }

    private fun resolvePdfAndLoad() {
        val latexProject = project.service<LaTeXProjectService>()
        val rootDoc = latexProject.resolveRootFor(texFile) ?: latexProject.findRootDocument()
        if (rootDoc == null) {
            panel.showStatus("No root document found. Add a % !TEX root comment or a \\documentclass.")
            return
        }

        val baseName = rootDoc.name.removeSuffix(".tex")
        val pdfVf = rootDoc.parent?.findChild("$baseName.pdf")
        if (pdfVf == null) {
            panel.showStatus("No PDF yet. Compile to preview.")
            return
        }

        resolvedPdfFile = File(pdfVf.path)
        panel.loadPdf(resolvedPdfFile!!)

        val syncService = project.service<LaTeXPdfSyncService>()
        panel.showStaleBanner(!syncService.isPdfCurrent())
    }

    private fun subscribeToVfsChanges() {
        project.messageBus.connect(this).subscribe(VirtualFileManager.VFS_CHANGES, object : BulkFileListener {
            override fun after(events: List<VFileEvent>) {
                val pdfPath = resolvedPdfFile?.absolutePath ?: return
                if (events.any { it.path == pdfPath }) {
                    ApplicationManager.getApplication().invokeLater {
                        panel.reload(preserveScroll = true)
                        val syncService = project.service<LaTeXPdfSyncService>()
                        panel.showStaleBanner(!syncService.isPdfCurrent())
                    }
                }
            }
        })
    }

    private fun subscribeToAcadusEvents() {
        project.messageBus.connect(this).subscribe(AcadusEvents.TOPIC, object : AcadusEvents {
            override fun propagationCompleted() {
                ApplicationManager.getApplication().invokeLater {
                    val syncService = project.service<LaTeXPdfSyncService>()
                    panel.showStaleBanner(!syncService.isPdfCurrent())
                }
            }

            override fun pdfStateChanged() {
                ApplicationManager.getApplication().invokeLater {
                    val syncService = project.service<LaTeXPdfSyncService>()
                    panel.showStaleBanner(!syncService.isPdfCurrent())
                }
            }
        })
    }
}
