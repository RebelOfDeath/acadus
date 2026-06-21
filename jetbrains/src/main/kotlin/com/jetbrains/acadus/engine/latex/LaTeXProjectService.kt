package com.jetbrains.acadus.engine.latex

import com.intellij.openapi.components.Service
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.VfsUtilCore
import com.intellij.openapi.vfs.VirtualFile

@Service(Service.Level.PROJECT)
class LaTeXProjectService(private val project: Project) {

    companion object {
        private val TEX_ROOT_MAGIC = Regex("""%\s*!TEX\s+root\s*=\s*(.+)""", RegexOption.IGNORE_CASE)
        private val DOCUMENT_CLASS = Regex("""\\documentclass""")
    }

    fun findRootDocument(): VirtualFile? {
        val baseDir = project.guessProjectDir() ?: return null

        val fromMagic = findByMagicComment(baseDir)
        if (fromMagic != null) return fromMagic

        return findByDocumentClass(baseDir)
    }

    fun isLaTeXProject(): Boolean {
        val baseDir = project.guessProjectDir() ?: return false
        var found = false
        VfsUtilCore.iterateChildrenRecursively(baseDir, { vf ->
            !found && (!vf.name.startsWith(".") || vf == baseDir)
        }) { vf ->
            if (!vf.isDirectory && vf.extension?.lowercase() == "tex") {
                found = true
                return@iterateChildrenRecursively false
            }
            true
        }
        return found
    }

    fun resolveIncludedFiles(rootFile: VirtualFile): List<VirtualFile> {
        val result = mutableListOf<VirtualFile>()
        val visited = mutableSetOf<String>()
        collectIncludes(rootFile, result, visited)
        return result
    }

    private fun collectIncludes(file: VirtualFile, result: MutableList<VirtualFile>, visited: MutableSet<String>) {
        if (file.path in visited) return
        visited.add(file.path)
        result.add(file)

        val content = try {
            String(file.contentsToByteArray(), Charsets.UTF_8)
        } catch (_: Exception) {
            return
        }

        val inputPattern = Regex("""\\(?:input|include)\s*\{([^}]+)\}""")
        val parentDir = file.parent ?: return

        for (match in inputPattern.findAll(content)) {
            var path = match.groupValues[1].trim()
            if (!path.endsWith(".tex")) path += ".tex"

            val included = parentDir.findFileByRelativePath(path)
                ?: project.guessProjectDir()?.findFileByRelativePath(path)
            if (included != null && !included.isDirectory) {
                collectIncludes(included, result, visited)
            }
        }
    }

    private fun findByMagicComment(baseDir: VirtualFile): VirtualFile? {
        var result: VirtualFile? = null
        VfsUtilCore.iterateChildrenRecursively(baseDir, { vf ->
            result == null && (!vf.name.startsWith(".") || vf == baseDir)
        }) { vf ->
            if (!vf.isDirectory && vf.extension?.lowercase() == "tex") {
                val content = try {
                    String(vf.contentsToByteArray(), Charsets.UTF_8)
                } catch (_: Exception) { "" }

                val match = TEX_ROOT_MAGIC.find(content)
                if (match != null) {
                    val rootPath = match.groupValues[1].trim()
                    result = vf.parent?.findFileByRelativePath(rootPath)
                        ?: baseDir.findFileByRelativePath(rootPath)
                    return@iterateChildrenRecursively false
                }
            }
            true
        }
        return result
    }

    private fun findByDocumentClass(baseDir: VirtualFile): VirtualFile? {
        var result: VirtualFile? = null
        VfsUtilCore.iterateChildrenRecursively(baseDir, { vf ->
            result == null && (!vf.name.startsWith(".") || vf == baseDir)
        }) { vf ->
            if (!vf.isDirectory && vf.extension?.lowercase() == "tex") {
                val content = try {
                    String(vf.contentsToByteArray(), Charsets.UTF_8)
                } catch (_: Exception) { "" }

                if (DOCUMENT_CLASS.containsMatchIn(content)) {
                    result = vf
                    return@iterateChildrenRecursively false
                }
            }
            true
        }
        return result
    }
}
