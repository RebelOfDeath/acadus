package io.acadus.engine.tikz

import junit.framework.TestCase
import java.nio.ByteBuffer

class TikzImageFormatsTest : TestCase() {

    fun testSniff() {
        assertEquals(TikzImageFormats.Kind.PNG, TikzImageFormats.sniff(png(10, 20)))
        assertEquals(TikzImageFormats.Kind.PDF, TikzImageFormats.sniff("%PDF-1.5\n".toByteArray()))
        assertEquals(TikzImageFormats.Kind.SVG, TikzImageFormats.sniff("<?xml version=\"1.0\"?>\n<!-- a -->\n<svg/>".toByteArray()))
        assertNull(TikzImageFormats.sniff("<html><svg/></html>".toByteArray()))
        assertNull(TikzImageFormats.sniff(ByteArray(0)))
    }

    fun testSizes() {
        val plain = TikzImageFormats.naturalSize(TikzImageFormats.Kind.PNG, png(72, 144))!!
        assertEquals(72.27, plain.widthPt, 0.001)
        assertEquals(144.54, plain.heightPt, 0.001)
        // 300 dots per inch, written in pixels per metre.
        val dense = TikzImageFormats.naturalSize(TikzImageFormats.Kind.PNG, png(300, 300, 11811))!!
        assertEquals(72.27, dense.widthPt, 0.01)
        val pdf = TikzImageFormats.naturalSize(TikzImageFormats.Kind.PDF, "%PDF-1.5 /MediaBox [0 0 72 36]".toByteArray())!!
        assertEquals(72.27, pdf.widthPt, 0.001)
        val svg = TikzImageFormats.svgSize("<svg width=\"1in\" height=\"2in\">")!!
        assertEquals(144.54, svg.heightPt, 0.001)
        assertNull(TikzImageFormats.svgSize("<svg width=\"50%\" height=\"50%\">"))
        assertNull(TikzImageFormats.naturalSize(TikzImageFormats.Kind.PNG, ByteArray(5)))
    }

    fun testExternalReferences() {
        assertEquals("http://x/a.png", TikzImageFormats.externalReference("<svg><image href=\"http://x/a.png\"/></svg>"))
        assertEquals("../secret.png", TikzImageFormats.externalReference("<svg><image xlink:href='../secret.png'/></svg>"))
        assertEquals("an entity declaration", TikzImageFormats.externalReference("<!ENTITY x SYSTEM \"file:///etc/passwd\"><svg/>"))
        assertNull(TikzImageFormats.externalReference("<svg><a href=\"https://x\"><use href=\"#a\"/></a><rect fill=\"url(#g)\"/></svg>"))
    }

    companion object {
        fun png(width: Int, height: Int, perMetre: Int? = null): ByteArray {
            val out = ByteBuffer.allocate(8 + 25 + (if (perMetre != null) 21 else 0) + 12)
            out.put(byteArrayOf(-119, 80, 78, 71, 13, 10, 26, 10))
            out.putInt(13).put("IHDR".toByteArray()).putInt(width).putInt(height).put(byteArrayOf(8, 2, 0, 0, 0)).putInt(0)
            if (perMetre != null) out.putInt(9).put("pHYs".toByteArray()).putInt(perMetre).putInt(perMetre).put(1).putInt(0)
            out.putInt(0).put("IDAT".toByteArray()).putInt(0)
            return out.array()
        }
    }
}
