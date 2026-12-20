package com.jetbrains.acadus.ui.latex

import com.jetbrains.acadus.engine.latex.TexFiles
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.editor.event.CaretEvent
import com.intellij.openapi.editor.event.CaretListener
import com.intellij.openapi.editor.event.VisibleAreaEvent
import com.intellij.openapi.editor.event.VisibleAreaListener
import com.intellij.openapi.fileEditor.TextEditor
import com.intellij.openapi.fileEditor.TextEditorWithPreview
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile
import com.jetbrains.acadus.engine.latex.LaTeXPdfViewStateService
import com.jetbrains.acadus.engine.latex.LaTeXProjectService
import com.jetbrains.acadus.engine.latex.SyncTeXService
import java.io.File
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit

class AcadusLaTeXEditorWithPreview(
    private val project: Project,
    srcTextEditor: TextEditor,
    private val pdfPreviewEditor: AcadusPdfPreviewEditor,
    private val texFile: VirtualFile
) : TextEditorWithPreview(srcTextEditor, pdfPreviewEditor, "LaTeX Preview") {

    // V4: debounce for caret/scroll events
    private val debounceExecutor = ScheduledThreadPoolExecutor(1).also {
        it.setRemoveOnCancelPolicy(true)
    }
    private var pendingSync: ScheduledFuture<*>? = null
    private var lastEventWasCaret = false

    init {
        wireForwardSync()
        wireInverseSync()
    }

    // V4: wire caret and scroll listeners for forward sync
    private fun wireForwardSync() {
        val editor = textEditor.editor

        editor.caretModel.addCaretListener(object : CaretListener {
            override fun caretPositionChanged(event: CaretEvent) {
                lastEventWasCaret = true
                scheduleSync()
            }
        }, this)

        editor.scrollingModel.addVisibleAreaListener(object : VisibleAreaListener {
            override fun visibleAreaChanged(e: VisibleAreaEvent) {
                if (!lastEventWasCaret) scheduleSync()
                lastEventWasCaret = false
            }
        }, this)
    }

    // V5: wire double-click inverse sync listener
    private fun wireInverseSync() {
        pdfPreviewEditor.addClickListener { page, xPt, yPt ->
            ApplicationManager.getApplication().executeOnPooledThread {
                performInverseSync(page, xPt, yPt)
            }
        }
    }

    /** Called on the UI thread by the caret and scroll listeners, so the caret is read here. */
    private fun scheduleSync() {
        val line = textEditor.editor.caretModel.logicalPosition.line + 1
        val isCaret = lastEventWasCaret
        pendingSync?.cancel(false)
        pendingSync = debounceExecutor.schedule({
            performForwardSync(line, isCaret)
        }, 200, TimeUnit.MILLISECONDS)
    }

    /** The last line synced and the PDF version it was synced against, so scrolling on one line runs no process. */
    @Volatile
    private var lastSynced: Triple<Int, String, Long>? = null

    /** The root document of [texFile], kept while the .tex files and the two documents are unchanged. */
    @Volatile
    private var cachedRoot: Pair<List<Long>, VirtualFile>? = null

    private fun rootDocument(): VirtualFile? {
        val structure = TexFiles.getInstance(project).structureStamp()
        cachedRoot?.let { (key, root) ->
            if (root.isValid && key == listOf(structure, texFile.modificationStamp, root.modificationStamp)) return root
        }
        val latexProject = project.service<LaTeXProjectService>()
        val root = latexProject.resolveRootFor(texFile) ?: latexProject.findRootDocument() ?: return null
        cachedRoot = listOf(structure, texFile.modificationStamp, root.modificationStamp) to root
        return root
    }

    private fun performForwardSync(line: Int, isCaret: Boolean) {
        if (project.isDisposed) return
        val syncService = project.service<SyncTeXService>()
        if (!syncService.isAvailable()) return

        val rootDoc = rootDocument() ?: return
        val baseName = rootDoc.name.removeSuffix(".tex")
        val pdfVf = rootDoc.parent?.findChild("$baseName.pdf") ?: return
        val pdf = File(pdfVf.path)
        val synced = Triple(line, pdf.path, pdf.lastModified())
        if (!isCaret && synced == lastSynced) return

        val location = syncService.forward(texFile, line, pdf) ?: return
        lastSynced = synced
        ApplicationManager.getApplication().invokeLater({
            pdfPreviewEditor.scrollTo(location.page, location.y, highlight = isCaret)
        }, { project.isDisposed })
    }

    private fun performInverseSync(page: Int, xPt: Double, yPt: Double) {
        val syncService = project.service<SyncTeXService>()
        if (!syncService.isAvailable()) return

        val rootDoc = rootDocument() ?: return
        val baseName = rootDoc.name.removeSuffix(".tex")
        val pdfVf = rootDoc.parent?.findChild("$baseName.pdf") ?: return
        val pdf = File(pdfVf.path)

        val location = syncService.inverse(page, xPt, yPt, pdf) ?: return

        // Record where the user actually clicked before navigating away: if that navigation
        // opens a different .tex file's own split editor, its PDF pane is a brand-new panel that
        // would otherwise reset to page one instead of staying where the user just was.
        project.service<LaTeXPdfViewStateService>().record(pdf.absolutePath, page, yPt)

        ApplicationManager.getApplication().invokeLater {
            val vf = com.intellij.openapi.vfs.LocalFileSystem.getInstance()
                .findFileByPath(location.filePath) ?: return@invokeLater
            com.intellij.openapi.fileEditor.OpenFileDescriptor(
                project, vf, location.line - 1, (location.column - 1).coerceAtLeast(0)
            ).navigate(true)

            // Flash target line for ~1 second
            val fileEditorManager = com.intellij.openapi.fileEditor.FileEditorManager.getInstance(project)
            val targetEditor = (fileEditorManager.getSelectedEditor(vf) as? TextEditor)?.editor ?: return@invokeLater
            val lineIdx = (location.line - 1).coerceIn(0, targetEditor.document.lineCount - 1)
            val startOffset = targetEditor.document.getLineStartOffset(lineIdx)
            val endOffset = targetEditor.document.getLineEndOffset(lineIdx)
            val attr = com.intellij.openapi.editor.markup.TextAttributes().also {
                // A softer band on dark editor backgrounds, where full-strength yellow glares.
                it.backgroundColor = com.intellij.ui.JBColor(java.awt.Color(255, 215, 0, 120), java.awt.Color(150, 120, 30, 140))
            }
            val highlighter = targetEditor.markupModel.addRangeHighlighter(
                startOffset, endOffset,
                com.intellij.openapi.editor.markup.HighlighterLayer.SELECTION - 1,
                attr,
                com.intellij.openapi.editor.markup.HighlighterTargetArea.LINES_IN_RANGE
            )
            javax.swing.Timer(1000) { targetEditor.markupModel.removeHighlighter(highlighter) }.also {
                it.isRepeats = false
                it.start()
            }
        }
    }

    override fun dispose() {
        super.dispose()
        debounceExecutor.shutdownNow()
    }
}
