package io.acadus.engine.latex

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.CapturingProcessHandler
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.Service
import com.intellij.openapi.diagnostic.thisLogger
import com.intellij.openapi.project.Project
import java.io.File
import java.util.concurrent.atomic.AtomicReference

/** A place in the PDF. [boxes] are what to mark, one per typeset line of the source line. */
data class PdfLocation(
    val page: Int,
    val x: Double,
    val y: Double,
    val height: Double,
    val boxes: List<PdfBox> = emptyList(),
)

/** The box of one typeset line, in points from the page's top left: [x] is its left edge and [y] its bottom edge. */
data class PdfBox(val page: Int, val x: Double, val y: Double, val width: Double, val height: Double) {
    internal fun isInside(outer: PdfBox): Boolean =
        page == outer.page &&
            x >= outer.x - BOX_TOLERANCE_PT &&
            x + width <= outer.x + outer.width + BOX_TOLERANCE_PT &&
            y <= outer.y + BOX_TOLERANCE_PT &&
            y - height >= outer.y - outer.height - BOX_TOLERANCE_PT
}

private const val BOX_TOLERANCE_PT = 0.5

/** A box counts as a container of a line when it is this many times higher, and higher than [CONTAINER_MIN_PT]. */
private const val CONTAINER_RATIO = 3
private const val CONTAINER_MIN_PT = 72.0

/** A box this high is the text block or a column. It says nothing about the line, so the matched point is marked in it. */
private const val TEXT_BLOCK_MIN_PT = 300.0
private const val LINE_ABOVE_PT = 8.0
private const val LINE_BELOW_PT = 2.0

/**
 * The boxes of every record in `synctex view` output. A source line that wraps has one record per typeset line, and
 * each names the box of that line: `h` and `v` are its left and bottom edge, `W` and `H` its size (`x` and `y` are a
 * point inside it). A box around other results, such as the whole column, is left out, and so is a box inside
 * another result. When there is only the column, as for a blank line or a macro that makes whole paragraphs, the box
 * is one line of text at the matched point. VS Code: `parseViewBoxes`.
 */
internal fun parseViewBoxes(output: String): List<PdfBox> {
    val all = mutableListOf<PdfBox>()
    val baselines = mutableListOf<Double?>()
    var page: Int? = null
    val fields = mutableMapOf<Char, Double?>()
    fun finish() {
        val width = fields['W'] ?: return
        val height = fields['H'] ?: return
        if (width <= 0 || height <= 0) return
        all += PdfBox(page ?: return, fields['h'] ?: return, fields['v'] ?: return, width, height)
        baselines += fields['y']
    }
    for (line in output.lines()) {
        if (line.startsWith("Page:")) {
            finish()
            fields.clear()
            page = line.substringAfter("Page:").trim().toIntOrNull()
        } else if (line.length > 1 && line[1] == ':' && line[0] in "hvyWH") {
            fields[line[0]] = line.substring(2).trim().toDoubleOrNull()
        }
    }
    finish()

    val lines = all.zip(baselines).filter { (box, _) ->
        box.height <= CONTAINER_MIN_PT || all.none { box.height > CONTAINER_RATIO * it.height && it.isInside(box) }
    }.map { (box, baseline) ->
        if (box.height < TEXT_BLOCK_MIN_PT || baseline == null) box
        else box.copy(y = baseline + LINE_BELOW_PT, height = LINE_ABOVE_PT + LINE_BELOW_PT)
    }
    // Largest first, so that of two equal boxes the first one stays.
    val kept = mutableListOf<Int>()
    for (i in lines.indices.sortedByDescending { lines[it].width * lines[it].height }) {
        if (kept.none { lines[i].isInside(lines[it]) }) kept += i
    }
    return kept.sorted().map { lines[it] }
}

data class SourceLocation(val filePath: String, val line: Int, val column: Int)

@Service(Service.Level.PROJECT)
class SyncTeXService(private val project: Project) {

    private val availabilityCache = AtomicReference<Boolean?>(null)

    // LRU cache: (texPath, line, pdfLastModified) -> PdfLocation
    private val forwardCache = object : LinkedHashMap<Triple<String, Int, Long>, PdfLocation>(512, 0.75f, true) {
        override fun removeEldestEntry(eldest: Map.Entry<Triple<String, Int, Long>, PdfLocation>) = size > 512
    }

    fun isAvailable(): Boolean {
        return availabilityCache.get() ?: run {
            val result = try {
                val cmd = GeneralCommandLine("synctex", "help")
                val handler = CapturingProcessHandler(cmd)
                handler.runProcess(5000).exitCode != 127
            } catch (_: Exception) {
                false
            }
            availabilityCache.set(result)
            result
        }
    }

    fun forward(texFile: com.intellij.openapi.vfs.VirtualFile, line: Int, pdf: File): PdfLocation? {
        ApplicationManager.getApplication().assertIsNonDispatchThread()
        val pdfMtime = pdf.lastModified()
        val cacheKey = Triple(texFile.path, line, pdfMtime)
        synchronized(forwardCache) {
            forwardCache[cacheKey]?.let { return it }
        }

        val pdfDir = pdf.parentFile ?: return null
        val compileDirPath = pdfDir.absolutePath
        // synctex expects the tex path as seen at compile time (compile-dir-relative)
        val texRelPath = if (texFile.path.startsWith(compileDirPath)) {
            texFile.path.removePrefix(compileDirPath).removePrefix("/")
        } else texFile.path

        val output = runSyncTexView(line, texRelPath, pdf, pdfDir)
            ?: runSyncTexView(line, texFile.path, pdf, pdfDir)
            ?: return null

        val result = parseViewOutput(output)
            ?.copy(boxes = trim(parseViewBoxes(output), File(texFile.path), line, pdf)) ?: return null
        synchronized(forwardCache) {
            forwardCache[cacheKey] = result
        }
        return result
    }

    /** The last SyncTeX file read, with its path, time and size. */
    @Volatile
    private var loaded: Pair<Triple<String, Long, Long>, SyncTeXFile>? = null

    /** [boxes] cut to the words of [line], or as they are when the SyncTeX file cannot tell. */
    private fun trim(boxes: List<PdfBox>, texFile: File, line: Int, pdf: File): List<PdfBox> {
        if (boxes.isEmpty()) return boxes
        return try {
            val source = SyncTeXFile.besides(pdf) ?: return boxes
            val stamp = Triple(source.path, source.lastModified(), source.length())
            val file = loaded?.takeIf { it.first == stamp }?.second
                ?: SyncTeXFile.read(source).also { loaded = stamp to it }
            val tags = file.tagsOf(texFile, pdf.parentFile)
            if (tags.isEmpty()) boxes else file.trim(boxes, tags, line)
        } catch (e: java.io.IOException) {
            thisLogger().debug("reading the SyncTeX file failed", e) // being written, or damaged
            boxes
        }
    }

    fun inverse(page: Int, xPt: Double, yPt: Double, pdf: File): SourceLocation? {
        ApplicationManager.getApplication().assertIsNonDispatchThread()
        val pdfDir = pdf.parentFile ?: return null
        val cmd = GeneralCommandLine("synctex", "edit", "-o", "$page:$xPt:$yPt:${pdf.name}")
            .withWorkDirectory(pdfDir)
        return try {
            val handler = CapturingProcessHandler(cmd)
            val output = handler.runProcess(10000)
            if (output.exitCode == 0) parseEditOutput(output.stdout) else null
        } catch (e: Exception) {
            thisLogger().debug("synctex edit failed", e)
            null
        }
    }

    private fun runSyncTexView(line: Int, texPath: String, pdf: File, workDir: File): String? {
        val cmd = GeneralCommandLine("synctex", "view", "-i", "$line:0:$texPath", "-o", pdf.name)
            .withWorkDirectory(workDir)
        return try {
            val handler = CapturingProcessHandler(cmd)
            val output = handler.runProcess(10000)
            if (output.exitCode == 0 && output.stdout.contains("Page:")) output.stdout else null
        } catch (e: Exception) {
            thisLogger().debug("synctex view failed", e)
            null
        }
    }

    internal fun parseViewOutput(output: String): PdfLocation? {
        var page: Int? = null
        var x: Double? = null
        var y: Double? = null
        var height: Double? = null
        for (line in output.lines()) {
            when {
                line.startsWith("Page:") -> page = line.substringAfter("Page:").trim().toIntOrNull()
                line.startsWith("x:") -> x = line.substringAfter("x:").trim().toDoubleOrNull()
                line.startsWith("y:") -> y = line.substringAfter("y:").trim().toDoubleOrNull()
                line.startsWith("H:") -> height = line.substringAfter("H:").trim().toDoubleOrNull()
            }
            if (page != null && x != null && y != null && height != null) break
        }
        return if (page != null && x != null && y != null && height != null)
            PdfLocation(page, x, y, height) else null
    }

    internal fun parseEditOutput(output: String): SourceLocation? {
        var filePath: String? = null
        var line: Int? = null
        var column: Int? = null
        for (l in output.lines()) {
            when {
                l.startsWith("Input:") -> filePath = l.substringAfter("Input:").trim()
                l.startsWith("Line:") -> line = l.substringAfter("Line:").trim().toIntOrNull()
                l.startsWith("Column:") -> column = l.substringAfter("Column:").trim().toIntOrNull()
            }
            if (filePath != null && line != null && column != null) break
        }
        if (filePath == null || line == null) return null

        // Normalize: resolve compile-dir-relative paths against the project base
        val resolvedPath = resolveTexPath(filePath)
        return SourceLocation(resolvedPath ?: filePath, line, column ?: 0)
    }

    private fun resolveTexPath(path: String): String? {
        val file = File(path)
        if (file.isAbsolute && file.exists()) return path
        val basePath = project.basePath ?: return null
        val resolved = File(basePath, path)
        return if (resolved.exists()) resolved.absolutePath else null
    }
}
