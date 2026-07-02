package com.jetbrains.acadus.ui.latex

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.service
import com.intellij.openapi.editor.event.CaretEvent
import com.intellij.openapi.editor.event.CaretListener
import com.intellij.openapi.editor.event.VisibleAreaEvent
import com.intellij.openapi.editor.event.VisibleAreaListener
import com.intellij.openapi.fileEditor.TextEditor
import com.intellij.openapi.fileEditor.TextEditorWithPreview
import com.intellij.openapi.project.Project
import com.intellij.openapi.util.Alarm
import com.intellij.openapi.vfs.VirtualFile
import com.jetbrains.acadus.engine.latex.LaTeXPdfSyncService
import com.jetbrains.acadus.engine.latex.LaTeXProjectService
import com.jetbrains.acadus.engine.latex.SyncTeXService
import java.io.File

class AcadusLaTeXEditorWithPreview(
    private val project: Project,
    val textEditor: TextEditor,
    val previewEditor: AcadusPdfPreviewEditor,
    private val texFile: VirtualFile
) : TextEditorWithPreview(textEditor, previewEditor, "LaTeX Preview") {

    // V4: debounce alarm for caret/scroll events
    private val syncAlarm = Alarm(Alarm.ThreadToUse.POOLED_THREAD, this)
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
        previewEditor.addClickListener { page, xPt, yPt ->
            ApplicationManager.getApplication().executeOnPooledThread {
                performInverseSync(page, xPt, yPt)
            }
        }
    }

    private fun scheduleSync() {
        syncAlarm.cancelAllRequests()
        syncAlarm.addRequest({ performForwardSync() }, 200)
    }

    private fun performForwardSync() {
        val syncService = project.service<SyncTeXService>()
        if (!syncService.isAvailable()) return

        val layout = layout
        if (layout == Layout.SHOW_EDITOR_ONLY) return

        val editor = textEditor.editor
        val line = editor.caretModel.logicalPosition.line + 1

        val latexProject = project.service<LaTeXProjectService>()
        val rootDoc = latexProject.resolveRootFor(texFile) ?: latexProject.findRootDocument() ?: return
        val baseName = rootDoc.name.removeSuffix(".tex")
        val pdfVf = rootDoc.parent?.findChild("$baseName.pdf") ?: return
        val pdf = File(pdfVf.path)

        val location = syncService.forward(texFile, line, pdf) ?: return
        previewEditor.scrollTo(location.page, location.y, highlight = lastEventWasCaret)
        lastEventWasCaret = false
    }

    private fun performInverseSync(page: Int, xPt: Double, yPt: Double) {
        val syncService = project.service<SyncTeXService>()
        if (!syncService.isAvailable()) return

        val latexProject = project.service<LaTeXProjectService>()
        val rootDoc = latexProject.resolveRootFor(texFile) ?: latexProject.findRootDocument() ?: return
        val baseName = rootDoc.name.removeSuffix(".tex")
        val pdfVf = rootDoc.parent?.findChild("$baseName.pdf") ?: return
        val pdf = File(pdfVf.path)

        val location = syncService.inverse(page, xPt, yPt, pdf) ?: return

        ApplicationManager.getApplication().invokeLater {
            val vf = com.intellij.openapi.vfs.LocalFileSystem.getInstance()
                .findFileByPath(location.filePath) ?: return@invokeLater
            com.intellij.openapi.fileEditor.OpenFileDescriptor(
                project, vf, location.line - 1, (location.column - 1).coerceAtLeast(0)
            ).navigate(true)

            // Flash target line for ~1 second
            val fileEditorManager = com.intellij.openapi.fileEditor.FileEditorManager.getInstance(project)
            val targetEditor = (fileEditorManager.getSelectedEditor(vf) as? TextEditor)?.editor ?: return@invokeLater
            val startOffset = targetEditor.document.getLineStartOffset(
                (location.line - 1).coerceIn(0, targetEditor.document.lineCount - 1)
            )
            val endOffset = targetEditor.document.getLineEndOffset(
                (location.line - 1).coerceIn(0, targetEditor.document.lineCount - 1)
            )
            val attr = com.intellij.openapi.editor.markup.TextAttributes().also {
                it.backgroundColor = java.awt.Color(255, 215, 0, 120)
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
}
