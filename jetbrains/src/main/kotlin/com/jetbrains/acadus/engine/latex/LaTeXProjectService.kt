package com.jetbrains.acadus.engine.latex

import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.VfsUtilCore
import com.intellij.openapi.vfs.VirtualFile
import com.jetbrains.acadus.settings.AcadusProjectSettings

@Service(Service.Level.PROJECT)
class LaTeXProjectService(private val project: Project) {

    companion object {
        private val TEX_ROOT_MAGIC = Regex("""%\s*!TEX\s+root\s*=\s*(.+)""", RegexOption.IGNORE_CASE)
        private val DOCUMENT_CLASS = Regex("""\\documentclass""")
    }

    /**
     * The manuscript's root document, which compiles, citation checks and the .bib lookup use.
     * An explicit **LaTeX root document** setting wins, since it exists precisely for projects
     * where detection picks the wrong file; then a `% !TEX root` magic comment anywhere, then
     * the first file with `\documentclass`.
     */
    fun findRootDocument(): VirtualFile? {
        val baseDir = project.guessProjectDir() ?: return null

        configuredRootDocument(baseDir)?.let { return it }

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

    /**
     * V1: Resolve the root document for a given .tex file.
     *
     * Precedence:
     * 1. File's own % !TEX root magic comment.
     * 2. Project setting latexRootDocument when set.
     * 3. Reverse include-closure: find the root whose closure contains this file.
     * 4. The file itself if it contains \documentclass; otherwise null.
     */
    fun resolveRootFor(file: VirtualFile): VirtualFile? {
        val content = ReadAction.compute<String, Exception> {
            try { String(file.contentsToByteArray(), Charsets.UTF_8) } catch (_: Exception) { "" }
        }

        // 1. File's own magic comment
        val magicMatch = TEX_ROOT_MAGIC.find(content)
        if (magicMatch != null) {
            val rootPath = magicMatch.groupValues[1].trim()
            val resolved = file.parent?.findFileByRelativePath(rootPath)
                ?: project.guessProjectDir()?.findFileByRelativePath(rootPath)
            if (resolved != null) return resolved
        }

        // 2. Project setting
        project.guessProjectDir()?.let { configuredRootDocument(it) }?.let { return it }

        // 3. Reverse include-closure
        val rootFiles = findAllRootFiles()
        for (rootFile in rootFiles) {
            if (rootFile.path == file.path) continue
            val closure = resolveIncludedFiles(rootFile)
            if (closure.any { it.path == file.path }) return rootFile
        }

        // 4. File itself if it has \documentclass
        if (DOCUMENT_CLASS.containsMatchIn(content)) return file

        return null
    }

    /** The root document set in project settings, if it is set and the file exists. */
    private fun configuredRootDocument(baseDir: VirtualFile): VirtualFile? {
        val path = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state.latexRootDocument.trim()
        if (path.isBlank()) return null
        return baseDir.findFileByRelativePath(path)?.takeIf { !it.isDirectory }
    }

    private fun findAllRootFiles(): List<VirtualFile> {
        return ReadAction.compute<List<VirtualFile>, Exception> {
            val baseDir = project.guessProjectDir() ?: return@compute emptyList()
            val result = mutableListOf<VirtualFile>()
            VfsUtilCore.iterateChildrenRecursively(baseDir, { vf ->
                !vf.name.startsWith(".") || vf == baseDir
            }) { vf ->
                if (!vf.isDirectory && vf.extension?.lowercase() == "tex") {
                    val c = try { String(vf.contentsToByteArray(), Charsets.UTF_8) } catch (_: Exception) { "" }
                    if (DOCUMENT_CLASS.containsMatchIn(c)) result.add(vf)
                }
                true
            }
            result
        }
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
            ReadAction.compute<String, Exception> {
                String(file.contentsToByteArray(), Charsets.UTF_8)
            }
        } catch (_: Exception) {
            return
        }

        // V1: extended to cover \subfile{} in addition to \input{}/\include{}
        val inputPattern = Regex("""\\(?:input|include|subfile)\s*\{([^}]+)\}""")
        // V1: \import{dir}{file} and \subimport{dir}{file}
        val importPattern = Regex("""\\(?:import|subimport)\s*\{([^}]*)\}\s*\{([^}]+)\}""")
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

        for (match in importPattern.findAll(content)) {
            val dir = match.groupValues[1].trim()
            var name = match.groupValues[2].trim()
            if (!name.endsWith(".tex")) name += ".tex"
            val path = if (dir.isBlank()) name else "$dir/$name"
            val included = parentDir.findFileByRelativePath(path)
                ?: project.guessProjectDir()?.findFileByRelativePath(path)
            if (included != null && !included.isDirectory) {
                collectIncludes(included, result, visited)
            }
        }
    }

    private fun findByMagicComment(baseDir: VirtualFile): VirtualFile? {
        return ReadAction.compute<VirtualFile?, Exception> {
            var result: VirtualFile? = null
            VfsUtilCore.iterateChildrenRecursively(baseDir, { vf ->
                result == null && (!vf.name.startsWith(".") || vf == baseDir)
            }) { vf ->
                if (!vf.isDirectory && vf.extension?.lowercase() == "tex") {
                    val content = try { String(vf.contentsToByteArray(), Charsets.UTF_8) } catch (_: Exception) { "" }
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
            result
        }
    }

    private fun findByDocumentClass(baseDir: VirtualFile): VirtualFile? {
        return ReadAction.compute<VirtualFile?, Exception> {
            var result: VirtualFile? = null
            VfsUtilCore.iterateChildrenRecursively(baseDir, { vf ->
                result == null && (!vf.name.startsWith(".") || vf == baseDir)
            }) { vf ->
                if (!vf.isDirectory && vf.extension?.lowercase() == "tex") {
                    val content = try { String(vf.contentsToByteArray(), Charsets.UTF_8) } catch (_: Exception) { "" }
                    if (DOCUMENT_CLASS.containsMatchIn(content)) {
                        result = vf
                        return@iterateChildrenRecursively false
                    }
                }
                true
            }
            result
        }
    }
}
