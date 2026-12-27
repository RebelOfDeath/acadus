package io.acadus.ui.latex

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ReadAction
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
import com.intellij.ui.GotItTooltip
import io.acadus.engine.AcadusEvents
import io.acadus.engine.latex.LaTeXPdfSyncService
import io.acadus.engine.latex.LaTeXPdfViewStateService
import io.acadus.engine.latex.LaTeXProjectService
import io.acadus.engine.latex.PdfBox
import java.awt.Point as AwtPoint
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
    @Volatile var resolvedPdfFile: File? = null

    init {
        ApplicationManager.getApplication().invokeLater {
            if (!project.isDisposed) {
                panel.showStatus("Resolving PDF…")
            }
        }

        // A FileEditor is only ever constructed by a FileEditorProvider once a project has
        // already finished opening, so there's no need to defer this past project startup.
        if (!project.isDisposed) {
            subscribeToVfsChanges()
            subscribeToAcadusEvents()

            ApplicationManager.getApplication().executeOnPooledThread {
                if (!project.isDisposed) {
                    resolvePdfAndLoad()
                }
            }
        }
    }

    // --- V4/V5 pass-throughs ---

    fun scrollTo(page: Int, yPt: Double, highlight: Boolean, boxes: List<PdfBox> = emptyList()) {
        ApplicationManager.getApplication().invokeLater {
            if (!project.isDisposed) {
                panel.scrollTo(page, yPt, highlight, boxes)
                resolvedPdfFile?.let {
                    project.service<LaTeXPdfViewStateService>().record(it.absolutePath, page, yPt)
                }
            }
        }
    }

    fun addClickListener(listener: ClickListener) {
        panel.clickListener = listener
    }

    // --- FileEditor implementation ---

    // ONB2: show the preview Got It tooltip the first time this editor opens
    private var previewTooltipShown = false

    override fun getComponent(): JComponent {
        if (!previewTooltipShown) {
            previewTooltipShown = true
            ApplicationManager.getApplication().invokeLater {
                if (!project.isDisposed) {
                    GotItTooltip(
                        "acadus.gotit.latexpreview",
                        "Double-click the PDF to jump to the source line. The caret follows into the PDF automatically."
                    ).show(panel.scrollPane) { _, _ -> AwtPoint(panel.scrollPane.width / 2, 0) }
                }
            }
        }
        return panel
    }

    override fun getPreferredFocusedComponent(): JComponent = panel.scrollPane
    override fun getName(): String = "PDF Preview"
    override fun getState(level: FileEditorStateLevel): FileEditorState = FileEditorState.INSTANCE
    override fun setState(state: FileEditorState) {}
    override fun isModified(): Boolean = false
    override fun isValid(): Boolean = !project.isDisposed && resolvedPdfFile?.exists() == true
    override fun addPropertyChangeListener(listener: PropertyChangeListener) { pcs.addPropertyChangeListener(listener) }
    override fun removePropertyChangeListener(listener: PropertyChangeListener) { pcs.removePropertyChangeListener(listener) }
    override fun getFile(): VirtualFile = texFile
    override fun dispose() { panel.dispose() }

    // All VFS work runs on a pooled thread; UI updates are dispatched via invokeLater
    private fun resolvePdfAndLoad() {
        if (project.isDisposed) return

        ApplicationManager.getApplication().assertIsNonDispatchThread()

        val latexProject = project.service<LaTeXProjectService>()
        val rootDoc = ReadAction.compute<VirtualFile?, Exception> {
            if (project.isDisposed) null
            else latexProject.resolveRootFor(texFile) ?: latexProject.findRootDocument()
        }

        if (rootDoc == null) {
            ApplicationManager.getApplication().invokeLater {
                if (!project.isDisposed) {
                    panel.showStatus("No root document found. Add a % !TEX root comment or a \\documentclass.")
                }
            }
            return
        }

        val baseName = rootDoc.name.removeSuffix(".tex")
        val pdfVf = ReadAction.compute<VirtualFile?, Exception> {
            if (project.isDisposed) null
            else rootDoc.parent?.findChild("$baseName.pdf")
        }

        if (pdfVf == null) {
            ApplicationManager.getApplication().invokeLater {
                if (!project.isDisposed) {
                    panel.showStatus("No PDF yet. Compile to preview.")
                }
            }
            return
        }

        resolvedPdfFile = File(pdfVf.path)
        val pdfFile = resolvedPdfFile!!

        // isPdfCurrent() reads the state file and hashes source files; do it off EDT
        val stale = !project.service<LaTeXPdfSyncService>().isPdfCurrent()

        ApplicationManager.getApplication().invokeLater {
            if (!project.isDisposed) {
                panel.showStaleBanner(stale)
                // Fit to width on first open, once the document is loaded. The nested invokeLater
                // lets the panel lay out before fitWidth() reads the viewport dimensions.
                panel.loadPdf(pdfFile) { javax.swing.SwingUtilities.invokeLater {
                    if (!project.isDisposed) {
                        panel.fitWidth()
                        // A sibling editor for another file in the same multi-file project may
                        // already have scrolled this same root PDF elsewhere (e.g. a SyncTeX
                        // jump into this file); land there instead of resetting to page one, so
                        // the PDF pane reads as one persistent view, consistent with Overleaf.
                        val target = project.service<LaTeXPdfViewStateService>().lastKnown(pdfFile.absolutePath)
                        if (target != null) {
                            panel.scrollTo(target.page, target.yPt, highlight = false)
                        }
                    }
                } }
            }
        }
    }

    private fun subscribeToVfsChanges() {
        project.messageBus.connect(this).subscribe(VirtualFileManager.VFS_CHANGES, object : BulkFileListener {
            override fun after(events: List<VFileEvent>) {
                if (project.isDisposed) return

                val pdfPath = resolvedPdfFile?.absolutePath ?: return
                if (events.any { it.path == pdfPath }) {
                    // Reload on pooled thread, then update UI
                    ApplicationManager.getApplication().executeOnPooledThread {
                        if (project.isDisposed) return@executeOnPooledThread

                        val stale = !project.service<LaTeXPdfSyncService>().isPdfCurrent()
                        ApplicationManager.getApplication().invokeLater {
                            if (!project.isDisposed) {
                                panel.reload(preserveScroll = true)
                                panel.showStaleBanner(stale)
                            }
                        }
                    }
                }
            }
        })
    }

    private fun subscribeToAcadusEvents() {
        project.messageBus.connect(this).subscribe(AcadusEvents.TOPIC, object : AcadusEvents {
            override fun propagationCompleted() {
                ApplicationManager.getApplication().executeOnPooledThread {
                    if (project.isDisposed) return@executeOnPooledThread

                    val stale = !project.service<LaTeXPdfSyncService>().isPdfCurrent()
                    ApplicationManager.getApplication().invokeLater {
                        if (!project.isDisposed) {
                            panel.showStaleBanner(stale)
                        }
                    }
                }
            }

            override fun pdfStateChanged() {
                if (project.isDisposed) return

                if (resolvedPdfFile == null) {
                    // No PDF has ever loaded in this editor (e.g. the first compile just
                    // succeeded after earlier failures); try to resolve and load it now.
                    ApplicationManager.getApplication().executeOnPooledThread {
                        if (!project.isDisposed) {
                            resolvePdfAndLoad()
                        }
                    }
                    return
                }

                // A compile just finished and rewrote the PDF on disk; reload it directly instead
                // of waiting on subscribeToVfsChanges()'s VFS_CHANGES listener, which depends on the
                // platform's refresh firing a matching content-change event for this exact path and
                // can lag or miss it, leaving the stale render on screen until the tab is reopened.
                ApplicationManager.getApplication().executeOnPooledThread {
                    if (project.isDisposed) return@executeOnPooledThread

                    val stale = !project.service<LaTeXPdfSyncService>().isPdfCurrent()
                    ApplicationManager.getApplication().invokeLater {
                        if (!project.isDisposed) {
                            panel.reload(preserveScroll = true)
                            panel.showStaleBanner(stale)
                        }
                    }
                }
            }

            override fun compilationFailed(log: String) {
                ApplicationManager.getApplication().invokeLater {
                    if (!project.isDisposed) {
                        panel.showCompileError(log)
                    }
                }
            }
        })
    }
}