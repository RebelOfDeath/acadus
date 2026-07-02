package com.jetbrains.acadus.ui.latex

import com.intellij.openapi.application.AppExecutorUtil
import com.intellij.openapi.diagnostic.thisLogger
import com.intellij.ui.JBColor
import com.intellij.ui.components.JBScrollPane
import com.intellij.util.ui.JBUIScale
import org.apache.pdfbox.Loader
import org.apache.pdfbox.pdmodel.PDDocument
import org.apache.pdfbox.rendering.PDFRenderer
import java.awt.*
import java.awt.event.MouseAdapter
import java.awt.event.MouseEvent
import java.awt.geom.Rectangle2D
import java.awt.image.BufferedImage
import java.io.File
import java.util.concurrent.Future
import java.util.concurrent.atomic.AtomicBoolean
import javax.swing.*
import javax.swing.event.ChangeEvent
import javax.swing.event.ChangeListener

typealias ClickListener = (page: Int, xPt: Double, yPt: Double) -> Unit

class PdfPreviewPanel : JPanel(BorderLayout()), com.intellij.openapi.Disposable {

    // --- State ---

    private var document: PDDocument? = null
    private var renderer: PDFRenderer? = null
    private var pdfFile: File? = null
    private var zoom = 1.0f
    private var highlightPage: Int = -1
    private var highlightYFrac: Double = 0.0
    private var highlightFadeTimer: Timer? = null
    private var highlightAlpha = 0f

    private val pagePanel = PagePanel()
    val scrollPane = JBScrollPane(pagePanel)

    private val statusLabel = JLabel("Open a .tex file to preview its PDF", SwingConstants.CENTER)
    private val cardLayout = CardLayout()
    private val cards = JPanel(cardLayout)

    private val staleBanner = StaleBanner()
    private val renderCache = object : LinkedHashMap<Pair<Int, Float>, BufferedImage>(12, 0.75f, true) {
        override fun removeEldestEntry(e: Map.Entry<Pair<Int, Float>, BufferedImage>) = size > 12
    }
    private val pendingRenders = mutableMapOf<Int, Future<*>>()
    private val executor = AppExecutorUtil.createBoundedApplicationPoolExecutor("AcadusPdfRender", 2)

    var clickListener: ClickListener? = null

    companion object {
        private const val CARD_STATUS = "status"
        private const val CARD_PDF = "pdf"
        private const val PAGE_GAP = 8
    }

    init {
        cards.add(statusLabel, CARD_STATUS)
        val pdfArea = JPanel(BorderLayout())
        pdfArea.add(staleBanner, BorderLayout.NORTH)
        pdfArea.add(scrollPane, BorderLayout.CENTER)
        cards.add(pdfArea, CARD_PDF)

        add(cards, BorderLayout.CENTER)
        cardLayout.show(cards, CARD_STATUS)

        pagePanel.addMouseListener(object : MouseAdapter() {
            override fun mouseClicked(e: MouseEvent) {
                if (e.clickCount == 2) handleDoubleClick(e)
            }
        })
    }

    fun loadPdf(file: File, preserveScroll: Boolean = false) {
        val savedViewport = if (preserveScroll) scrollPane.viewport.viewPosition else null

        closeDocument()
        pdfFile = file

        try {
            document = Loader.loadPDF(file)
            renderer = PDFRenderer(document)
            clearCache()
            pagePanel.revalidate()
            pagePanel.repaint()
            cardLayout.show(cards, CARD_PDF)

            if (savedViewport != null) {
                SwingUtilities.invokeLater { scrollPane.viewport.viewPosition = savedViewport }
            }
        } catch (e: Exception) {
            thisLogger().warn("Failed to load PDF: ${file.path}", e)
            showStatus("Failed to load PDF: ${e.message}")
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

    fun setZoom(z: Float) {
        zoom = z.coerceIn(0.25f, 4.0f)
        clearCache()
        pagePanel.revalidate()
        pagePanel.repaint()
    }

    fun showStaleBanner(show: Boolean) {
        staleBanner.isVisible = show
    }

    fun scrollTo(page: Int, yPt: Double, highlight: Boolean) {
        val doc = document ?: return
        if (page < 1 || page > doc.numberOfPages) return

        val pageBounds = pagePanel.getPageBounds(page - 1) ?: return
        val scale = effectiveScale()
        val pageHeightPt = doc.getPage(page - 1).mediaBox.height.toDouble()
        // synctex y is from top in PDF point space; convert to screen y within the page
        val yScreen = (yPt / pageHeightPt) * pageBounds.height

        val targetY = (pageBounds.y + yScreen - scrollPane.viewport.height / 3).toInt().coerceAtLeast(0)
        scrollPane.viewport.viewPosition = Point(0, targetY)

        if (highlight) {
            highlightPage = page - 1
            highlightYFrac = yPt / pageHeightPt
            highlightAlpha = 0.35f
            highlightFadeTimer?.stop()
            highlightFadeTimer = Timer(50) { _ ->
                highlightAlpha -= 0.035f
                if (highlightAlpha <= 0f) {
                    highlightAlpha = 0f
                    highlightPage = -1
                    (highlightFadeTimer as? Timer)?.stop()
                }
                pagePanel.repaint()
            }.also { it.start() }
        }
    }

    private fun handleDoubleClick(e: MouseEvent) {
        val doc = document ?: return
        val pt = e.point
        for (i in 0 until doc.numberOfPages) {
            val bounds = pagePanel.getPageBounds(i) ?: continue
            if (bounds.contains(pt)) {
                val scale = effectiveScale()
                val page = doc.getPage(i)
                val pageWidthPt = page.mediaBox.width.toDouble()
                val pageHeightPt = page.mediaBox.height.toDouble()
                val xPt = (pt.x - bounds.x) / scale * (pageWidthPt / bounds.width)
                val yPt = (pt.y - bounds.y) / bounds.height * pageHeightPt
                clickListener?.invoke(i + 1, xPt, yPt)
                return
            }
        }
    }

    private fun effectiveScale(): Float {
        return zoom * JBUIScale.sysScale(this)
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
    }

    override fun dispose() {
        closeDocument()
        executor.shutdown()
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
            val x = (parent?.width?.let { (it - w) / 2 } ?: 0).coerceAtLeast(PAGE_GAP)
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

            val doc = document ?: return
            val clip = g2.clipBounds
            val viewport = scrollPane.viewport.viewRect

            for (i in 0 until doc.numberOfPages) {
                val bounds = getPageBounds(i) ?: continue
                if (!bounds.intersects(clip)) continue

                // Page shadow
                g2.color = JBColor(Color(180, 180, 180), Color(60, 60, 60))
                g2.fillRect(bounds.x + 2, bounds.y + 2, bounds.width, bounds.height)

                // Page background
                g2.color = JBColor.WHITE
                g2.fillRect(bounds.x, bounds.y, bounds.width, bounds.height)

                val scale = effectiveScale()
                val dpi = 72f * scale
                val zoomBucket = (zoom * 10).toInt() / 10f

                val image = synchronized(renderCache) { renderCache[Pair(i, zoomBucket)] }
                if (image != null) {
                    g2.drawImage(image, bounds.x, bounds.y, bounds.width, bounds.height, null)
                } else {
                    // Placeholder
                    g2.color = JBColor(Color(240, 240, 240), Color(70, 70, 70))
                    g2.fillRect(bounds.x, bounds.y, bounds.width, bounds.height)
                    scheduleRender(i, dpi, zoomBucket)
                }

                // Highlight band
                if (highlightPage == i && highlightAlpha > 0f) {
                    val bandH = (bounds.height * 0.025).toInt().coerceAtLeast(4)
                    val bandY = bounds.y + (highlightYFrac * bounds.height).toInt() - bandH / 2
                    g2.composite = AlphaComposite.getInstance(AlphaComposite.SRC_OVER, highlightAlpha)
                    g2.color = Color(255, 200, 0)
                    g2.fillRect(bounds.x, bandY.coerceIn(bounds.y, bounds.y + bounds.height - bandH), bounds.width, bandH)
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
                    val img = r.renderImageWithDPI(pageIndex, dpi)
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
            pdfFile?.let { f ->
                val project = com.intellij.openapi.project.ProjectManager.getInstance().openProjects
                    .firstOrNull() ?: return
                project.service<com.jetbrains.acadus.engine.latex.LaTeXPdfSyncService>().compileNow()
            }
        }
    }
}
