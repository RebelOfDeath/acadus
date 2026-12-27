package io.acadus.engine.latex

import java.io.File
import java.io.InputStream
import java.util.zip.GZIPInputStream
import kotlin.math.abs
import kotlin.math.max

/** A part of a typeset line that comes from one source line, in points from the page's left. */
internal data class LinePart(val tag: Int, val line: Int, val start: Double, val end: Double)

/** A horizontal box of the page and the source lines its words come from. */
internal data class TypesetLine(val box: PdfBox, val parts: List<LinePart>)

/**
 * The `.synctex.gz` file itself, for what `synctex view` does not print: which part of a typeset line comes from which
 * source line. [inputs] are the input files as TeX named them, by tag, and [lines] the horizontal boxes by page.
 * VS Code: `SyncTeXFile.ts`.
 */
internal class SyncTeXFile(val inputs: Map<Int, String>, val lines: Map<Int, List<TypesetLine>>) {

    /** The tags of [texFile] in a file that TeX wrote in [dir]. */
    fun tagsOf(texFile: File, dir: File): Set<Int> {
        val wanted = texFile.canonicalPath
        return inputs.filterValues { name ->
            val input = File(name)
            input.name == texFile.name && (if (input.isAbsolute) input else File(dir, name)).canonicalPath == wanted
        }.keys
    }

    /**
     * Cuts each box to the words that come from [line] of the input files [tags]. A box whose words all come from
     * other lines is left out when another box has some. Boxes that are not in the file stay as they are.
     */
    fun trim(boxes: List<PdfBox>, tags: Set<Int>, line: Int): List<PdfBox> {
        var trimmed = false
        val result = boxes.map { box ->
            val typeset = lines[box.page].orEmpty().filter { (b, _) ->
                abs(b.y - box.y) <= Y_TOLERANCE_PT && abs(b.height - box.height) <= Y_TOLERANCE_PT &&
                    abs(b.x - box.x) <= X_TOLERANCE_PT && abs(b.width - box.width) <= X_TOLERANCE_PT
            }
            if (typeset.isEmpty()) return@map box to false
            val parts = typeset.flatMap { it.parts }.filter { it.line == line && it.tag in tags && it.end > it.start }
            if (parts.isEmpty()) return@map box to true
            trimmed = true
            val start = parts.minOf { it.start }
            box.copy(x = start, width = parts.maxOf { it.end } - start) to false
        }
        return result.filter { (_, other) -> !trimmed || !other }.map { it.first }
    }

    private class Frame(
        val horizontal: Boolean, val tag: Int, val line: Int,
        val x: Long, val y: Long, val width: Long, val height: Long, val depth: Long,
    ) {
        class Part(val tag: Int, val line: Int, val start: Long, var end: Long)

        /** Where the next word starts: the end of the last glue. */
        var cursor = x

        /** The end of the word being read; null between words. */
        var end: Long? = null
        private var last: Pair<Int, Int>? = null
        val parts = mutableListOf<Part>()

        fun addContent(to: Long, tag: Int, line: Int) {
            end = max(end ?: cursor, to)
            if (tag != this.tag || line != this.line) last = tag to line
        }

        /**
         * Ends the word being read. TeX makes the glue after a word while it reads the line the word is on, so the
         * glue names the word's line; the records inside a word carry the line of the glue before it. What TeX adds at
         * the end of a paragraph has the line of the box, which is where the paragraph ended, and says nothing about
         * the word.
         */
        fun endWord(after: Pair<Int, Int>?) {
            val wordEnd = end ?: return
            val box = tag to line
            val source = after?.takeIf { it != box } ?: last ?: box
            val previous = parts.lastOrNull()
            if (previous != null && previous.tag == source.first && previous.line == source.second) previous.end = wordEnd
            else parts += Part(source.first, source.second, cursor, wordEnd)
            cursor = wordEnd
            end = null
        }
    }

    companion object {
        /** Scaled points in a PDF point: 65536 * 72.27 / 72. */
        private const val SP_PER_PT = 65781.76

        /** The view tool and the file differ a little where glyphs stick out of the box. */
        private const val Y_TOLERANCE_PT = 0.5
        private const val X_TOLERANCE_PT = 4.0

        /** A larger file is not read: the highlight then covers whole lines. */
        private const val MAX_COMPRESSED_BYTES = 24L * 1024 * 1024

        private val RECORD =
            Regex("""^([a-z$(\[])(\d+),(\d+)(?:,-?\d+)?:(-?\d+),(=|-?\d+)(?::(-?\d+)(?:,(-?\d+),(-?\d+))?)?""")

        /** The SyncTeX file next to [pdf], compressed or not. */
        fun besides(pdf: File): File? = listOf(".synctex.gz", ".synctex")
            .map { File(pdf.parentFile, pdf.nameWithoutExtension + it) }
            .firstOrNull { it.isFile && it.length() <= MAX_COMPRESSED_BYTES }

        fun read(file: File): SyncTeXFile = file.inputStream().buffered().use { raw ->
            val input: InputStream = if (file.name.endsWith(".gz")) GZIPInputStream(raw) else raw
            input.bufferedReader().useLines { parse(it) }
        }

        /** Parses the rows of an uncompressed SyncTeX file. Records it does not know are skipped. */
        fun parse(rows: Sequence<String>): SyncTeXFile {
            val inputs = mutableMapOf<Int, String>()
            val lines = mutableMapOf<Int, MutableList<TypesetLine>>()
            var unit = 1.0
            var magnification = 1000.0
            var page = 0
            var inForm = false
            var lastY = 0L
            val stack = ArrayDeque<Frame>()
            for (row in rows) {
                val kind = row.firstOrNull() ?: continue
                when {
                    row.startsWith("Input:") -> {
                        val tag = row.substring(6).substringBefore(':').toIntOrNull() ?: continue
                        inputs[tag] = row.substring(6).substringAfter(':')
                    }
                    row.startsWith("Unit:") -> unit = row.substring(5).toDoubleOrNull() ?: 1.0
                    row.startsWith("Magnification:") -> magnification = row.substring(14).toDoubleOrNull() ?: 1000.0
                    row.startsWith("Postamble:") -> break
                    kind == '{' -> {
                        page = row.substring(1).toIntOrNull() ?: 0
                        stack.clear()
                    }
                    kind == '<' -> inForm = true
                    kind == '>' -> inForm = false
                    inForm -> continue
                    kind == ')' || kind == ']' -> {
                        val frame = stack.removeLastOrNull() ?: continue
                        if (!frame.horizontal) continue
                        frame.endWord(null)
                        if (frame.parts.isEmpty()) continue
                        val pt = unit * magnification / 1000 / SP_PER_PT
                        lines.getOrPut(page) { mutableListOf() } += TypesetLine(
                            PdfBox(
                                page, frame.x * pt, (frame.y + frame.depth) * pt,
                                frame.width * pt, (frame.height + frame.depth) * pt,
                            ),
                            frame.parts.map { LinePart(it.tag, it.line, it.start * pt, it.end * pt) },
                        )
                    }
                    else -> {
                        val m = RECORD.find(row)?.groupValues ?: continue
                        val tag = m[2].toIntOrNull() ?: continue
                        val line = m[3].toIntOrNull() ?: continue
                        val x = m[4].toLongOrNull() ?: continue
                        val y = if (m[5] == "=") lastY else m[5].toLongOrNull() ?: continue
                        lastY = y
                        val width = m[6].toLongOrNull() ?: 0
                        val parent = stack.lastOrNull()?.takeIf { it.horizontal }
                        when (kind) {
                            '(', '[' -> {
                                if (width > 0) parent?.addContent(x + width, tag, line)
                                stack += Frame(
                                    kind == '(', tag, line, x, y, width,
                                    m[7].toLongOrNull() ?: 0, m[8].toLongOrNull() ?: 0,
                                )
                            }
                            'k', 'g' -> parent?.run {
                                endWord(tag to line)
                                cursor = max(cursor, x)
                            }
                            // An empty box: the indent of a paragraph, or a strut.
                            'h', 'v' -> parent?.run { if (end == null) cursor = max(cursor, x + width) }
                            'x', '$' -> parent?.addContent(x, tag, line)
                            'r' -> parent?.addContent(x + width, tag, line)
                        }
                    }
                }
            }
            return SyncTeXFile(inputs, lines)
        }
    }
}
