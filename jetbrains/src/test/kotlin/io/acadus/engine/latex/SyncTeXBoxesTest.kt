package io.acadus.engine.latex

import io.acadus.ui.latex.boxBand
import junit.framework.TestCase
import java.awt.Rectangle

/** A source line that wraps was marked with one band across the page, over the other column of a two-column paper. */
class SyncTeXBoxesTest : TestCase() {

    private fun record(page: Int, x: Double, h: Double, v: Double, w: Double, height: Double) =
        "Page:$page\nx:$x\ny:${v - 2}\nh:$h\nv:$v\nW:$w\nH:$height\nbefore:\noffset:-1\nmiddle:\nafter:\n"

    fun testAWrappedLineHasOneBoxPerTypesetLine() {
        val output = record(1, 80.0, 72.0, 183.0, 228.0, 9.0) +
            record(1, 97.0, 72.0, 171.0, 228.0, 9.0) +
            record(1, 330.0, 310.0, 95.0, 228.0, 9.0)
        assertEquals(
            listOf(
                PdfBox(1, 72.0, 183.0, 228.0, 9.0),
                PdfBox(1, 72.0, 171.0, 228.0, 9.0),
                PdfBox(1, 310.0, 95.0, 228.0, 9.0),
            ),
            parseViewBoxes(output),
        )
    }

    fun testRepeatedBoxesTheColumnAndInnerBoxesAreLeftOut() {
        val output = record(1, 413.0, 310.0, 460.0, 228.0, 10.0) +
            record(1, 413.0, 310.0, 672.0, 228.0, 548.0) +
            record(1, 526.0, 310.0, 460.0, 228.0, 10.0) +
            record(1, 400.0, 390.0, 459.0, 20.0, 6.0)
        assertEquals(listOf(PdfBox(1, 310.0, 460.0, 228.0, 10.0)), parseViewBoxes(output))
    }

    fun testALineAtTheMatchedPointWhenThereIsOnlyTheColumn() {
        val output = record(1, 80.0, 72.0, 672.0, 228.0, 548.0).replace("y:670.0", "y:300.0")
        assertEquals(listOf(PdfBox(1, 72.0, 302.0, 228.0, 10.0)), parseViewBoxes(output))
    }

    fun testAHighBoxWithoutALineInItStays() {
        val output = record(1, 80.0, 72.0, 400.0, 228.0, 200.0) + record(2, 80.0, 72.0, 300.0, 228.0, 9.0)
        assertEquals(2, parseViewBoxes(output).size)
    }

    fun testIncompleteAndEmptyBoxesAreSkipped() {
        assertTrue(parseViewBoxes("Page:1\nx:1\ny:2\nH:3\n").isEmpty())
        assertTrue(parseViewBoxes(record(1, 1.0, 1.0, 9.0, 0.0, 5.0)).isEmpty())
        assertTrue(parseViewBoxes("").isEmpty())
    }

    fun testABandCoversItsColumnOnly() {
        // A 600 by 800 pt page drawn at twice its size, 10 px from the left and 20 px from the top.
        val band = boxBand(PdfBox(1, 72.0, 183.0, 228.0, 9.0), Rectangle(10, 20, 1200, 1600), 600.0, 800.0)
        assertEquals(Rectangle(154, 367, 456, 20), band)
    }
}
