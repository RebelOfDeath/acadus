package io.acadus.engine.tikz

import java.io.ByteArrayOutputStream
import java.util.zip.Inflater

/** What an image file is and how large TeX makes it, judged by its bytes. Port of `core/src/tikz/imageFormats.ts`. */
object TikzImageFormats {

    enum class Kind(val extension: String) { PNG("png"), JPG("jpg"), PDF("pdf"), SVG("svg"), EPS("eps") }

    /** A size in TeX points (72.27 to the inch). */
    data class Size(val widthPt: Double, val heightPt: Double)

    private const val PT_PER_INCH = 72.27
    private const val PT_PER_BP = 72.27 / 72

    private val PNG_MAGIC = intArrayOf(137, 80, 78, 71, 13, 10, 26, 10)
    private val PROLOG = Regex("""<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^\[>]*(\[[\s\S]*?\])?\s*>""")
    private val SVG_ROOT = Regex("""^<(\w+:)?svg[\s/>]""")

    private fun ByteArray.u8(at: Int): Int = this[at].toInt() and 0xff
    private fun ByteArray.u16(at: Int, little: Boolean = false): Int =
        if (little) u8(at) or (u8(at + 1) shl 8) else (u8(at) shl 8) or u8(at + 1)
    private fun ByteArray.u32(at: Int, little: Boolean = false): Long =
        if (little) u16(at, true).toLong() or (u16(at + 2, true).toLong() shl 16)
        else (u16(at).toLong() shl 16) or u16(at + 2).toLong()
    private fun ByteArray.latin1(from: Int = 0, to: Int = size): String =
        if (from >= size) "" else String(this, from, minOf(to, size) - from, Charsets.ISO_8859_1)

    fun sniff(data: ByteArray): Kind? {
        val head = data.copyOf(minOf(data.size, 4096))
        if (head.size >= 8 && (0 until 8).all { head.u8(it) == PNG_MAGIC[it] }) return Kind.PNG
        if (head.size >= 3 && head.u8(0) == 0xff && head.u8(1) == 0xd8 && head.u8(2) == 0xff) return Kind.JPG
        val ascii = head.latin1()
        if (ascii.startsWith("%PDF-")) return Kind.PDF
        if (ascii.startsWith("%!PS")) return Kind.EPS
        // The root element, after the XML declaration, comments and a document type.
        val text = head.toString(Charsets.UTF_8).removePrefix("\uFEFF").replace(PROLOG, "").trimStart()
        return if (SVG_ROOT.containsMatchIn(text)) Kind.SVG else null
    }

    private fun fromPixels(width: Long, height: Long, xDpi: Double, yDpi: Double) = Size(
        width / (if (xDpi > 0) xDpi else 72.0) * PT_PER_INCH,
        height / (if (yDpi > 0) yDpi else 72.0) * PT_PER_INCH,
    )

    private fun pngSize(data: ByteArray): Size? {
        if (data.size < 24) return null
        val width = data.u32(16)
        val height = data.u32(20)
        var xDpi = 72.0
        var yDpi = 72.0
        var at = 8L
        while (at + 12 <= data.size) {
            val i = at.toInt()
            val type = data.latin1(i + 4, i + 8)
            if (type == "IDAT") break
            // Unit 1 is pixels per metre. Unit 0 gives only an aspect ratio.
            if (type == "pHYs" && i + 17 <= data.size && data.u8(i + 16) == 1) {
                xDpi = data.u32(i + 8) * 0.0254
                yDpi = data.u32(i + 12) * 0.0254
            }
            at += 12 + data.u32(i)
        }
        return if (width > 0 && height > 0) fromPixels(width, height, xDpi, yDpi) else null
    }

    private fun exifDpi(body: ByteArray): Pair<Double, Double>? {
        if (body.latin1(0, 4) != "Exif" || body.size < 14) return null
        val tiff = body.copyOfRange(6, body.size)
        val little = tiff.latin1(0, 2) == "II"
        val ifd = tiff.u32(4, little)
        if (ifd + 2 > tiff.size) return null
        var x = 0.0
        var y = 0.0
        var unit = 2
        val count = tiff.u16(ifd.toInt(), little)
        var at = ifd.toInt() + 2
        var i = 0
        while (i < count && at + 12 <= tiff.size) {
            val tag = tiff.u16(at, little)
            if (tag == 0x0128) unit = tiff.u16(at + 8, little)
            if (tag == 0x011a || tag == 0x011b) {
                val offset = tiff.u32(at + 8, little)
                if (offset + 8 <= tiff.size) {
                    val denominator = tiff.u32(offset.toInt() + 4, little)
                    val value = tiff.u32(offset.toInt(), little).toDouble() / (if (denominator == 0L) 1L else denominator)
                    if (tag == 0x011a) x = value else y = value
                }
            }
            i++
            at += 12
        }
        val scale = when (unit) { 3 -> 2.54; 2 -> 1.0; else -> 0.0 }
        return if (x > 0 && y > 0 && scale > 0) x * scale to y * scale else null
    }

    private fun jpgSize(data: ByteArray): Size? {
        var jfif: Pair<Double, Double>? = null
        var exif: Pair<Double, Double>? = null
        var at = 2
        while (at + 4 <= data.size) {
            if (data.u8(at) != 0xff) return null
            val marker = data.u8(at + 1)
            if (marker == 0xff) {
                at++
                continue
            }
            val length = data.u16(at + 2)
            val body = data.copyOfRange(at + 4, maxOf(at + 4, minOf(data.size, at + 2 + length)))
            if (marker == 0xe0 && body.latin1(0, 4) == "JFIF" && body.size >= 12) {
                val scale = when (body.u8(7)) { 2 -> 2.54; 1 -> 1.0; else -> 0.0 }
                if (scale > 0) jfif = body.u16(8) * scale to body.u16(10) * scale
            } else if (marker == 0xe1) {
                exif = exifDpi(body) ?: exif
            } else if (marker in 0xc0..0xcf && marker != 0xc4 && marker != 0xc8 && marker != 0xcc && body.size >= 5) {
                val dpi = jfif ?: exif ?: (72.0 to 72.0)
                return fromPixels(body.u16(3).toLong(), body.u16(1).toLong(), dpi.first, dpi.second)
            }
            at += 2 + length
        }
        return null
    }

    private val STREAM = Regex("""stream\r?\n""")

    private fun inflate(data: ByteArray, from: Int, to: Int): String? {
        val inflater = Inflater()
        return try {
            inflater.setInput(data, from, to - from)
            val out = ByteArrayOutputStream()
            val buffer = ByteArray(8192)
            while (!inflater.finished() && out.size() < 16 * 1024 * 1024) {
                val n = inflater.inflate(buffer)
                if (n == 0) break
                out.write(buffer, 0, n)
            }
            out.toByteArray().latin1()
        } catch (_: Exception) {
            null
        } finally {
            inflater.end()
        }
    }

    /** The first crop box (else media box) of a PDF, looking into compressed object streams too. */
    private fun pdfSize(data: ByteArray): Size? {
        val raw = data.latin1()
        val texts = mutableListOf(raw)
        var search = 0
        while (true) {
            val match = STREAM.find(raw, search) ?: break
            val start = match.range.last + 1
            val end = raw.indexOf("endstream", start)
            if (end < 0) break
            if (raw.substring(maxOf(0, match.range.first - 300), match.range.first).contains("/ObjStm")) {
                inflate(data, start, end)?.let { texts.add(it) }
            }
            search = end + "endstream".length
        }
        for (box in listOf("CropBox", "MediaBox")) {
            val pattern = Regex("""/$box\s*\[\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)""")
            for (text in texts) {
                val found = pattern.find(text) ?: continue
                val n = found.groupValues.drop(1).map { it.toDoubleOrNull() ?: 0.0 }
                return Size(Math.abs(n[2] - n[0]) * PT_PER_BP, Math.abs(n[3] - n[1]) * PT_PER_BP)
            }
        }
        return null
    }

    private val BOUNDING_BOX = Regex("""%%BoundingBox:\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)""")

    private fun epsSize(data: ByteArray): Size? {
        val found = BOUNDING_BOX.find(data.latin1()) ?: return null
        val n = found.groupValues.drop(1).map { it.toDoubleOrNull() ?: 0.0 }
        return Size((n[2] - n[0]) * PT_PER_BP, (n[3] - n[1]) * PT_PER_BP)
    }

    private val SVG_TAG = Regex("""<(?:\w+:)?svg[\s\S]*?>""")
    private val VIEW_BOX = Regex("""\sviewBox\s*=\s*["']\s*\S+[\s,]+\S+[\s,]+([\d.]+)[\s,]+([\d.]+)""")
    private val PER_INCH = mapOf("" to 96.0, "px" to 96.0, "pt" to 72.0, "bp" to 72.0, "pc" to 6.0, "in" to 1.0, "cm" to 2.54, "mm" to 25.4)

    /** The size of an SVG from its `width` and `height` (CSS units, 96 to the inch) or else its `viewBox`. */
    fun svgSize(svg: String): Size? {
        val root = SVG_TAG.find(svg)?.value ?: return null
        fun length(name: String): Double? {
            val found = Regex("""\s$name\s*=\s*["']\s*([\d.]+)\s*(\w*)\s*["']""").find(root) ?: return null
            val unit = PER_INCH[found.groupValues[2]] ?: return null
            return found.groupValues[1].toDoubleOrNull()?.let { it / unit * PT_PER_INCH }
        }
        val width = length("width")
        val height = length("height")
        if (width != null && height != null && width > 0 && height > 0) return Size(width, height)
        val box = VIEW_BOX.find(root) ?: return null
        val w = box.groupValues[1].toDoubleOrNull() ?: return null
        val h = box.groupValues[2].toDoubleOrNull() ?: return null
        return Size(w * PT_PER_BP, h * PT_PER_BP)
    }

    /** The size TeX would give the file, or null when the bytes do not say. */
    fun naturalSize(kind: Kind, data: ByteArray): Size? = try {
        when (kind) {
            Kind.PNG -> pngSize(data)
            Kind.JPG -> jpgSize(data)
            Kind.PDF -> pdfSize(data)
            Kind.EPS -> epsSize(data)
            Kind.SVG -> svgSize(data.toString(Charsets.UTF_8))
        }
    } catch (_: IndexOutOfBoundsException) {
        null
    }

    private val ENTITY = Regex("<!ENTITY", RegexOption.IGNORE_CASE)
    private val ANCHOR = Regex("""<a[\s>][^>]*>""", RegexOption.IGNORE_CASE)
    private val REFERENCE = Regex("""(?:\bhref\s*=\s*["']|url\(\s*["']?|@import\s+["'])\s*([^"')\s]*)""", RegexOption.IGNORE_CASE)

    /** A reference an SVG makes to something outside itself, or null. Converting one must read no other file. */
    fun externalReference(svg: String): String? {
        if (ENTITY.containsMatchIn(svg)) return "an entity declaration"
        // Links (`<a href>`) are part of the picture and load nothing.
        for (match in REFERENCE.findAll(svg.replace(ANCHOR, ""))) {
            val target = match.groupValues[1]
            if (target.isNotEmpty() && !target.startsWith("#") && !target.startsWith("data:", ignoreCase = true)) return target
        }
        return null
    }
}
