package com.jetbrains.acadus.engine.latex

import com.intellij.openapi.components.Service
import com.intellij.openapi.project.Project
import java.util.concurrent.ConcurrentHashMap

/**
 * Remembers the last-viewed page/position of each compiled manuscript PDF, keyed by its absolute
 * path.
 *
 * A multi-file LaTeX project opens a separate [AcadusPdfPreviewEditor] per `.tex` file, each with
 * its own [PdfPreviewPanel] instance that would otherwise reset to page one on creation. Overleaf
 * shows one persistent PDF pane regardless of which source file is focused; this service lets
 * every panel that resolves to the same root PDF pick up where the logical view last was, so
 * switching files (e.g. via inverse SyncTeX) doesn't visibly reset the PDF.
 */
@Service(Service.Level.PROJECT)
class LaTeXPdfViewStateService(private val project: Project) {

    data class ScrollTarget(val page: Int, val yPt: Double)

    private val lastKnown = ConcurrentHashMap<String, ScrollTarget>()

    fun record(pdfAbsolutePath: String, page: Int, yPt: Double) {
        lastKnown[pdfAbsolutePath] = ScrollTarget(page, yPt)
    }

    fun lastKnown(pdfAbsolutePath: String): ScrollTarget? = lastKnown[pdfAbsolutePath]
}
