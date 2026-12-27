package io.acadus.ui.latex

import com.intellij.openapi.Disposable
import com.intellij.openapi.components.service
import com.intellij.openapi.diagnostic.thisLogger
import com.intellij.ui.JBColor
import com.intellij.ui.components.JBScrollPane
import io.acadus.engine.latex.PdfBox
import org.apache.pdfbox.Loader
import org.apache.pdfbox.pdmodel.PDDocument
import org.apache.pdfbox.rendering.PDFRenderer
import java.awt.*
import java.awt.event.MouseAdapter
import java.awt.event.MouseEvent
import java.awt.image.BufferedImage
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.Future
import javax.swing.*
import javax.swing.border.CompoundBorder

/** Where [box] is on a page drawn at [page] whose size is [widthPt] by [heightPt], with 1 px above and below. */
internal fun boxBand(box: PdfBox, page: Rectangle, widthPt: Double, heightPt: Double): Rectangle {
    val sx = page.width / widthPt
    val sy = page.height / heightPt
    val left = page.x + Math.floor(box.x * sx).toInt()
    val top = page.y + Math.floor((box.y - box.height) * sy).toInt() - 1
    val right = page.x + Math.ceil((box.x + box.width) * sx).toInt()
    val bottom = page.y + Math.ceil(box.y * sy).toInt() + 1
    return Rectangle(left, top, right - left, bottom - top).intersection(page)
}

typealias ClickListener = (page: Int, xPt: Double, yPt: Double) -> Unit

class PdfPreviewPanel : JPanel(BorderLayout()), Disposable {

    // --- State ---

    private var document: PDDocument? = null
    private var renderer: PDFRenderer? = null
    private var pdfFile: File? = null
    // (length, lastModified) of the file backing `document`/`renderer`; lets loadPdf() skip the
    // parse+rasterize pass when called again for a file that hasn't actually changed on disk
    // (e.g. a pdfStateChanged reload racing an in-flight initial load of the same PDF).
    private var loadedFileStamp: Pair<Long, Long>? = null
    private var zoom = 1.0f
    private var highlightPage: Int = -1
    private var highlightYFrac: Double = 0.0
    private var highlightBoxes: List<PdfBox> = emptyList()
    private var highlightFadeTimer: Timer? = null
    private var highlightAlpha = 0f

    private val pagePanel = PagePanel()
    val scrollPane = JBScrollPane(pagePanel)

    private val statusLabel = JLabel("Open a .tex file to preview its PDF", SwingConstants.CENTER)
    private val cardLayout = CardLayout()
    private val cards = JPanel(cardLayout)

    private val errorTextArea = JTextArea().apply {
        isEditable = false
        font = Font(Font.MONOSPACED, Font.PLAIN, 12)
    }

    private val staleBanner = StaleBanner()
    private val zoomToolbar = ZoomToolbar()

    // LRU cache: (pageIndex, zoomBucket) -> BufferedImage, at most 12 pages and RENDER_CACHE_BYTES.
    // A supersampled page on a HiDPI screen is tens of megabytes, so the count alone is no bound.
    private val renderCache = object : LinkedHashMap<Pair<Int, Float>, BufferedImage>(12, 0.75f, true) {
        override fun removeEldestEntry(e: Map.Entry<Pair<Int, Float>, BufferedImage>): Boolean {
            if (size > 12) return true
            var bytes = values.sumOf { it.width.toLong() * it.height * 4 }
            val it = entries.iterator()
            // Keep the newest two pages, so the visible ones never thrash.
            while (bytes > RENDER_CACHE_BYTES && size > 2 && it.hasNext()) {
                val img = it.next().value
                bytes -= img.width.toLong() * img.height * 4
                it.remove()
            }
            return false
        }
    }
    private val pendingRenders = java.util.concurrent.ConcurrentHashMap<Int, Future<*>>()
    // One thread: a PDDocument is not safe to render from two threads at once.
    private val executor = Executors.newSingleThreadExecutor { r -> Thread(r, "Acadus PDF render").apply { isDaemon = true } }
    // Bumped by every load, so a slow load that a newer one overtook is dropped.
    private var loadGeneration = 0
    @Volatile private var disposed = false

    var clickListener: ClickListener? = null

    companion object {
        private const val CARD_STATUS = "status"
        private const val CARD_PDF = "pdf"
        private const val CARD_ERROR = "error"
        private const val PAGE_GAP = 8
        // Rasterize slightly above display density so thin glyph strokes (e.g. the "fi" ligature)
        // survive PDFBox's antialiasing instead of being sampled right at the edge of visibility.
        private const val RENDER_SUPERSAMPLE = 2.5f
        private const val RENDER_CACHE_BYTES = 192L * 1024 * 1024
    }

    init {
        cards.add(statusLabel, CARD_STATUS)
        val pdfArea = JPanel(BorderLayout())
        val northArea = JPanel(BorderLayout())
        northArea.add(staleBanner, BorderLayout.NORTH)
        northArea.add(zoomToolbar, BorderLayout.SOUTH)
        pdfArea.add(northArea, BorderLayout.NORTH)
        pdfArea.add(scrollPane, BorderLayout.CENTER)
        cards.add(pdfArea, CARD_PDF)

        val errorPanel = JPanel(BorderLayout())
        val errorHeader = JLabel("LaTeX compilation failed").apply {
            border = BorderFactory.createEmptyBorder(8, 8, 8, 8)
            font = font.deriveFont(Font.BOLD)
            foreground = JBColor(Color(180, 0, 0), Color(255, 120, 120))
        }
        errorPanel.add(errorHeader, BorderLayout.NORTH)
        errorPanel.add(JBScrollPane(errorTextArea), BorderLayout.CENTER)
        cards.add(errorPanel, CARD_ERROR)

        add(cards, BorderLayout.CENTER)
        cardLayout.show(cards, CARD_STATUS)

        pagePanel.addMouseListener(object : MouseAdapter() {
            override fun mouseClicked(e: MouseEvent) {
                if (e.clickCount == 2) handleDoubleClick(e)
            }
        })
    }

    /**
     * Shows [file]. Parsing runs off the UI thread and the current document stays on screen
     * until the new one is ready; [onLoaded] runs on the UI thread once it shows (at once when
     * [file] is already loaded and unchanged).
     */
    fun loadPdf(file: File, preserveScroll: Boolean = false, onLoaded: (() -> Unit)? = null) {
        val stamp = file.length() to file.lastModified()
        if (document != null && pdfFile?.absolutePath == file.absolutePath && stamp == loadedFileStamp) {
            cardLayout.show(cards, CARD_PDF) // e.g. recovering from the error/status card
            onLoaded?.invoke()
            return
        }

        val savedViewport = if (preserveScroll) scrollPane.viewport.viewPosition else null
        val generation = ++loadGeneration
        com.intellij.openapi.application.ApplicationManager.getApplication().executeOnPooledThread {
            val loaded = runCatching { Loader.loadPDF(file) }
            SwingUtilities.invokeLater {
                if (disposed || generation != loadGeneration) {
                    loaded.getOrNull()?.let { runCatching { it.close() } }
                    return@invokeLater
                }
                loaded.onSuccess { doc ->
                    closeDocument()
                    pdfFile = file
                    document = doc
                    renderer = PDFRenderer(doc)
                    loadedFileStamp = stamp
                    pagePanel.revalidate()
                    pagePanel.repaint()
                    cardLayout.show(cards, CARD_PDF)
                    if (savedViewport != null) {
                        SwingUtilities.invokeLater { scrollPane.viewport.viewPosition = savedViewport }
                    }
                    onLoaded?.invoke()
                }.onFailure { e ->
                    thisLogger().warn("Failed to load PDF: ${file.path}", e)
                    pdfFile = file
                    showStatus("Failed to load PDF: ${e.message}")
                }
            }
        }
    }

    fun reload(preserveScroll: Boolean = true) {
        val f = pdfFile ?: return
        loadPdf(f, preserveScroll)
    }

    fun showStatus(message: String) {
        statusLabel.text = message
        cardLayout.show(cards, CARD_STATUS)
    }

    fun showCompileError(log: String) {
        errorTextArea.text = log
        errorTextArea.caretPosition = 0
        cardLayout.show(cards, CARD_ERROR)
    }

    fun setZoom(z: Float) {
        zoom = z.coerceIn(0.25f, 4.0f)
        zoomToolbar.updateLabel()
        clearCache()
        pagePanel.revalidate()
        pagePanel.repaint()
    }

    fun fitWidth() {
        val doc = document ?: return
        if (doc.numberOfPages == 0) return
        val page = doc.getPage(0)
        val viewWidth = scrollPane.viewport.width - PAGE_GAP * 2
        if (viewWidth <= 0) return
        val pageWidthPt = page.mediaBox.width * deviceScale()
        val newZoom = if (pageWidthPt > 0) viewWidth / pageWidthPt else 1.0f
        setZoom(newZoom)
    }

    fun showStaleBanner(show: Boolean) {
        staleBanner.isVisible = show
    }

    /**
     * Puts [yPt] of [page] a third down the pane. With [highlight] it marks [boxes], one per typeset line and
     * possibly on several pages, or a band across the page when there are none.
     */
    fun scrollTo(page: Int, yPt: Double, highlight: Boolean, boxes: List<PdfBox> = emptyList()) {
        val doc = document ?: return
        if (page < 1 || page > doc.numberOfPages) return

        val pageBounds = pagePanel.getPageBounds(page - 1) ?: return
        val pageHeightPt = doc.getPage(page - 1).mediaBox.height.toDouble()
        val yFrac = (yPt / pageHeightPt).coerceIn(0.0, 1.0)
        val yScreen = yFrac * pageBounds.height

        val targetY = (pageBounds.y + yScreen - scrollPane.viewport.height / 3).toInt().coerceAtLeast(0)
        scrollPane.viewport.viewPosition = Point(0, targetY)

        if (highlight) {
            highlightPage = page - 1
            highlightYFrac = yFrac
            highlightBoxes = boxes
            highlightAlpha = 0.35f
            highlightFadeTimer?.stop()
            val timer = Timer(50, null)
            timer.addActionListener {
                highlightAlpha -= 0.035f
                if (highlightAlpha <= 0f) {
                    highlightAlpha = 0f
                    highlightPage = -1
                    timer.stop()
                }
                pagePanel.repaint()
            }
            timer.start()
            highlightFadeTimer = timer
        }
    }

    private fun handleDoubleClick(e: MouseEvent) {
        val doc = document ?: return
        val pt = e.point
        for (i in 0 until doc.numberOfPages) {
            val bounds = pagePanel.getPageBounds(i) ?: continue
            if (bounds.contains(pt)) {
                val page = doc.getPage(i)
                val pageWidthPt = page.mediaBox.width.toDouble()
                val pageHeightPt = page.mediaBox.height.toDouble()
                val xPt = (pt.x - bounds.x).toDouble() / bounds.width * pageWidthPt
                val yPt = (pt.y - bounds.y).toDouble() / bounds.height * pageHeightPt
                clickListener?.invoke(i + 1, xPt, yPt)
                return
            }
        }
    }

    private fun effectiveScale(): Float {
        return zoom * deviceScale()
    }

    private fun deviceScale(): Float {
        return try {
            val transform = java.awt.GraphicsEnvironment.getLocalGraphicsEnvironment()
                .defaultScreenDevice.defaultConfiguration.defaultTransform
            transform.scaleX.toFloat()
        } catch (_: Exception) {
            1.0f
        }
    }

    private fun clearCache() {
        synchronized(renderCache) { renderCache.clear() }
        pendingRenders.values.forEach { it.cancel(false) }
        pendingRenders.clear()
    }

    private fun closeDocument() {
        clearCache()
        try { document?.close() } catch (_: Exception) {}
        document = null
        renderer = null
        loadedFileStamp = null
    }

    override fun dispose() {
        disposed = true
        closeDocument()
        executor.shutdownNow()
    }

    // Inner panel that renders the pages
    inner class PagePanel : JComponent() {
        init {
            isOpaque = false
        }

        fun getPageBounds(pageIndex: Int): Rectangle? {
            val doc = document ?: return null
            if (pageIndex >= doc.numberOfPages) return null

            val scale = effectiveScale()
            var y = PAGE_GAP
            for (i in 0 until pageIndex) {
                val page = doc.getPage(i)
                y += (page.mediaBox.height * scale).toInt() + PAGE_GAP
            }
            val page = doc.getPage(pageIndex)
            val w = (page.mediaBox.width * scale).toInt()
            val h = (page.mediaBox.height * scale).toInt()
            val parentWidth = parent?.width ?: (w + PAGE_GAP * 2)
            val x = ((parentWidth - w) / 2).coerceAtLeast(PAGE_GAP)
            return Rectangle(x, y, w, h)
        }

        override fun getPreferredSize(): Dimension {
            val doc = document ?: return Dimension(400, 400)
            val scale = effectiveScale()
            var totalH = PAGE_GAP
            var maxW = 0
            for (i in 0 until doc.numberOfPages) {
                val page = doc.getPage(i)
                totalH += (page.mediaBox.height * scale).toInt() + PAGE_GAP
                maxW = maxOf(maxW, (page.mediaBox.width * scale).toInt() + PAGE_GAP * 2)
            }
            return Dimension(maxOf(maxW, 400), maxOf(totalH, 400))
        }

        override fun paintComponent(g: Graphics) {
            val g2 = g as Graphics2D
            g2.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
            g2.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR)
            g2.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY)

            val doc = document ?: return
            val clip = g2.clipBounds ?: return

            for (i in 0 until doc.numberOfPages) {
                val bounds = getPageBounds(i) ?: continue
                if (!bounds.intersects(clip)) continue

                // Page shadow
                g2.color = JBColor(Color(180, 180, 180), Color(60, 60, 60))
                g2.fillRect(bounds.x + 2, bounds.y + 2, bounds.width, bounds.height)

                // Page background
                g2.color = JBColor.WHITE
                g2.fillRect(bounds.x, bounds.y, bounds.width, bounds.height)

                val zoomBucket = (zoom * 10).toInt() / 10f
                val dpi = 72f * zoom * deviceScale() * RENDER_SUPERSAMPLE

                val image = synchronized(renderCache) { renderCache[Pair(i, zoomBucket)] }
                if (image != null) {
                    g2.drawImage(image, bounds.x, bounds.y, bounds.width, bounds.height, null)
                } else {
                    g2.color = JBColor(Color(240, 240, 240), Color(70, 70, 70))
                    g2.fillRect(bounds.x, bounds.y, bounds.width, bounds.height)
                    scheduleRender(i, dpi, zoomBucket)
                }

                // Highlight bands
                if (highlightPage >= 0 && highlightAlpha > 0f) {
                    g2.composite = AlphaComposite.getInstance(AlphaComposite.SRC_OVER, highlightAlpha)
                    g2.color = Color(255, 200, 0)
                    val media = doc.getPage(i).mediaBox
                    for (box in highlightBoxes) {
                        if (box.page != i + 1) continue
                        val band = boxBand(box, bounds, media.width.toDouble(), media.height.toDouble())
                        g2.fillRect(band.x, band.y, band.width, band.height)
                    }
                    if (highlightBoxes.isEmpty() && highlightPage == i) {
                        val bandH = (bounds.height * 0.025).toInt().coerceAtLeast(4)
                        val rawBandY = bounds.y + (highlightYFrac * bounds.height).toInt() - bandH / 2
                        val bandY = rawBandY.coerceIn(bounds.y, bounds.y + bounds.height - bandH)
                        g2.fillRect(bounds.x, bandY, bounds.width, bandH)
                    }
                    g2.composite = AlphaComposite.getInstance(AlphaComposite.SRC_OVER, 1f)
                }

                // Page border
                g2.color = JBColor(Color(160, 160, 160), Color(100, 100, 100))
                g2.drawRect(bounds.x, bounds.y, bounds.width - 1, bounds.height - 1)
            }
        }

        private fun scheduleRender(pageIndex: Int, dpi: Float, zoomBucket: Float) {
            if (pendingRenders.containsKey(pageIndex)) return
            val r = renderer ?: return
            val future = executor.submit {
                try {
                    val img: BufferedImage = r.renderImageWithDPI(pageIndex, dpi)
                    synchronized(renderCache) { renderCache[Pair(pageIndex, zoomBucket)] = img }
                    SwingUtilities.invokeLater { repaint() }
                } catch (_: Exception) {
                }
                pendingRenders.remove(pageIndex)
            }
            pendingRenders[pageIndex] = future
        }
    }

    private inner class StaleBanner : JPanel(BorderLayout()) {
        private val label = JLabel("PDF is out of date with propagated values")
        private val compileLink = JButton("Compile").also {
            it.isBorderPainted = false
            it.isContentAreaFilled = false
            it.foreground = JBColor.BLUE
            it.cursor = Cursor.getPredefinedCursor(Cursor.HAND_CURSOR)
        }

        init {
            background = JBColor(Color(255, 243, 205), Color(80, 70, 20))
            border = BorderFactory.createEmptyBorder(4, 8, 4, 8)
            add(label, BorderLayout.CENTER)
            add(compileLink, BorderLayout.EAST)
            isVisible = false
            compileLink.addActionListener { compileLinkClicked() }
        }

        private fun compileLinkClicked() {
            val project = com.intellij.openapi.project.ProjectManager.getInstance().openProjects
                .firstOrNull() ?: return
            project.service<io.acadus.engine.latex.LaTeXPdfSyncService>().compileNow()
        }
    }

    private inner class ZoomToolbar : JPanel(FlowLayout(FlowLayout.CENTER, 4, 2)) {

        private val zoomLabel = JLabel("100%").also { it.preferredSize = Dimension(42, 20) }

        init {
            isOpaque = false
            border = BorderFactory.createMatteBorder(0, 0, 1, 0,
                JBColor(Color(200, 200, 200), Color(80, 80, 80)))

            val zoomOut = makeButton("−") { setZoom(zoom - 0.1f) }
            val zoomIn  = makeButton("+") { setZoom(zoom + 0.1f) }
            val fitBtn  = makeButton("Fit") { fitWidth() }

            add(zoomOut)
            add(zoomLabel)
            add(zoomIn)
            add(JSeparator(JSeparator.VERTICAL).also { it.preferredSize = Dimension(1, 16) })
            add(fitBtn)
            updateLabel()
        }

        fun updateLabel() {
            zoomLabel.text = "${(zoom * 100).toInt()}%"
            zoomLabel.horizontalAlignment = SwingConstants.CENTER
        }

        private fun makeButton(text: String, action: () -> Unit): JButton {
            return JButton(text).also {
                it.isBorderPainted = false
                it.isContentAreaFilled = false
                it.isFocusPainted = false
                it.font = it.font.deriveFont(12f)
                it.cursor = Cursor.getPredefinedCursor(Cursor.HAND_CURSOR)
                it.addActionListener { action() }
            }
        }
    }
}
