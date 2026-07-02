package com.jetbrains.acadus.engine.latex

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.CapturingProcessHandler
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.Service
import com.intellij.openapi.diagnostic.thisLogger
import com.intellij.openapi.project.Project
import java.io.File
import java.util.concurrent.atomic.AtomicReference

data class PdfLocation(val page: Int, val x: Double, val y: Double, val height: Double)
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

        val result = parseViewOutput(output) ?: return null
        synchronized(forwardCache) {
            forwardCache[cacheKey] = result
        }
        return result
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
