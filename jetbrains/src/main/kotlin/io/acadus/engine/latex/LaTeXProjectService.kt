package io.acadus.engine.latex

import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.VirtualFile
import io.acadus.settings.AcadusProjectSettings

@Service(Service.Level.PROJECT)
class LaTeXProjectService(private val project: Project) {

    companion object {
        private val TEX_ROOT_MAGIC = Regex("""%\s*!TEX\s+root\s*=\s*(.+)""", RegexOption.IGNORE_CASE)
        private val DOCUMENT_CLASS = Regex("""\\documentclass""")

        /** A deck of slides: a document of its own beside the manuscript, for example `slides/talk.tex`. */
        private val DECK_CLASS = Regex("""^[^%\n]*\\documentclass\s*(?:\[[^\]]*\])?\s*\{beamer\}""", RegexOption.MULTILINE)
    }

    /**
     * The manuscript's root document, which compiles and the .bib lookup use.
     * An explicit **LaTeX root document** setting wins, since it exists precisely for projects
     * where detection picks the wrong file; then a `% !TEX root` magic comment anywhere, then
     * the first file with `\documentclass`. A Beamer deck counts only when there is nothing else, so
     * that a talk beside the paper does not take its place.
     */
    fun findRootDocument(): VirtualFile? {
        val baseDir = project.guessProjectDir() ?: return null

        configuredRootDocument(baseDir)?.let { return it }

        val fromMagic = findByMagicComment(baseDir)
        if (fromMagic != null && !isDeck(fromMagic)) return fromMagic

        val fromClass = findByDocumentClass()
        return if (fromMagic != null && (fromClass == null || isDeck(fromClass))) fromMagic else fromClass
    }

    private fun read(file: VirtualFile): String = ReadAction.compute<String, Exception> {
        try { String(file.contentsToByteArray(), Charsets.UTF_8) } catch (_: Exception) { "" }
    }

    /** Whether a file is a Beamer deck with a preamble of its own. */
    private fun isDeck(file: VirtualFile): Boolean = DECK_CLASS.containsMatchIn(read(file))

    fun isLaTeXProject(): Boolean = TexFiles.getInstance(project).all().isNotEmpty()

    /**
     * V1: Resolve the root document for a given .tex file.
     *
     * Precedence:
     * 1. File's own % !TEX root magic comment.
     * 2. The file itself when it is a Beamer deck.
     * 3. Project setting latexRootDocument when set.
     * 4. Reverse include-closure: find the root whose closure contains this file.
     * 5. The file itself if it contains \documentclass; otherwise null.
     */
    fun resolveRootFor(file: VirtualFile): VirtualFile? {
        val content = read(file)

        // 1. File's own magic comment
        val magicMatch = TEX_ROOT_MAGIC.find(content)
        if (magicMatch != null) {
            val rootPath = magicMatch.groupValues[1].trim()
            val resolved = file.parent?.findFileByRelativePath(rootPath)
                ?: project.guessProjectDir()?.findFileByRelativePath(rootPath)
            if (resolved != null) return resolved
        }

        // 2. A deck
        if (DECK_CLASS.containsMatchIn(content)) return file

        // 3. Project setting
        project.guessProjectDir()?.let { configuredRootDocument(it) }?.let { return it }

        // 4. Reverse include-closure
        val rootFiles = findAllRootFiles()
        for (rootFile in rootFiles) {
            if (rootFile.path == file.path) continue
            val closure = resolveIncludedFiles(rootFile)
            if (closure.any { it.path == file.path }) return rootFile
        }

        // 5. File itself if it has \documentclass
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
        val texFiles = TexFiles.getInstance(project).all()
        return ReadAction.compute<List<VirtualFile>, Exception> {
            texFiles.filter { vf ->
                val c = try { String(vf.contentsToByteArray(), Charsets.UTF_8) } catch (_: Exception) { "" }
                DOCUMENT_CLASS.containsMatchIn(c)
            }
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
        val texFiles = TexFiles.getInstance(project).all()
        return ReadAction.compute<VirtualFile?, Exception> {
            for (vf in texFiles) {
                val content = try { String(vf.contentsToByteArray(), Charsets.UTF_8) } catch (_: Exception) { "" }
                val match = TEX_ROOT_MAGIC.find(content) ?: continue
                val rootPath = match.groupValues[1].trim()
                return@compute vf.parent?.findFileByRelativePath(rootPath) ?: baseDir.findFileByRelativePath(rootPath)
            }
            null
        }
    }

    private fun findByDocumentClass(): VirtualFile? {
        var deck: VirtualFile? = null
        for (file in TexFiles.getInstance(project).all()) {
            val content = read(file)
            if (!DOCUMENT_CLASS.containsMatchIn(content)) continue
            if (!DECK_CLASS.containsMatchIn(content)) return file
            deck = deck ?: file
        }
        return deck
    }
}
