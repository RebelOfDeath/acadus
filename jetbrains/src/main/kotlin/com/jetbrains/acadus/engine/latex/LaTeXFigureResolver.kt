package com.jetbrains.acadus.engine.latex

import com.intellij.openapi.vfs.VirtualFile

object LaTeXFigureResolver {

    val SUPPORTED_EXTENSIONS = listOf("pdf", "png", "jpg", "jpeg", "eps", "pgf", "svg", "tikz")

    private val LATEX_SEARCH_ORDER = listOf("pdf", "png", "jpg", "jpeg", "eps")

    fun resolveGraphicsPath(baseDirOrParent: VirtualFile, rawPath: String): VirtualFile? {
        val direct = baseDirOrParent.findFileByRelativePath(rawPath)
        if (direct != null && !direct.isDirectory) return direct

        if (rawPath.substringAfterLast('.', "").lowercase() in SUPPORTED_EXTENSIONS) {
            return null
        }

        for (ext in LATEX_SEARCH_ORDER) {
            val withExt = baseDirOrParent.findFileByRelativePath("$rawPath.$ext")
            if (withExt != null && !withExt.isDirectory) return withExt
        }

        return null
    }

    fun isSupportedFigureExtension(path: String): Boolean {
        val ext = path.substringAfterLast('.', "").lowercase()
        return ext in SUPPORTED_EXTENSIONS
    }

    fun isVectorFormat(path: String): Boolean {
        val ext = path.substringAfterLast('.', "").lowercase()
        return ext in listOf("pdf", "eps", "pgf", "svg", "tikz")
    }

    fun isRasterFormat(path: String): Boolean {
        val ext = path.substringAfterLast('.', "").lowercase()
        return ext in listOf("png", "jpg", "jpeg")
    }
}
