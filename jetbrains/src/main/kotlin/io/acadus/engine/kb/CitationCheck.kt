package io.acadus.engine.kb

import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import io.acadus.adapters.BibSyncService
import io.acadus.adapters.kb.CiteCheckReport
import io.acadus.engine.latex.projectBibFiles
import java.io.File

/** What the Check Citations action and the `acadus_check_citations` tool share: which `.bib` file to check, and where an entry is in it. */
object CitationCheck {

    const val NO_BIBLIOGRAPHY = "No bibliography found. Declare the .bib file with \\bibliography{} or \\addbibresource{} in the root document."

    /** The `.bib` file the manuscript's root document declares first, else the Zotero bibliography file, else the first `.bib` file of the project; null when there is none. */
    fun bibliography(project: Project): File? =
        project.service<BibSyncService>().bibliographyFiles().firstOrNull() ?: projectBibFiles(project).firstOrNull()

    /** Checks the project's bibliography, or [bib] when given. Throws [KnowledgeBaseException] with a message to show as it is. */
    fun run(project: Project, bib: File? = null, offline: Boolean = false, only: List<String> = emptyList(), indicator: ProgressIndicator? = null): Pair<File, CiteCheckReport> {
        val kb = KnowledgeBaseService.getInstance(project)
        kb.citeCheckProblem()?.let { throw KnowledgeBaseException(it) }
        val file = bib ?: bibliography(project) ?: throw KnowledgeBaseException(NO_BIBLIOGRAPHY)
        if (!file.isFile) throw KnowledgeBaseException("No such file: ${file.path}")
        return file to kb.checkCitations(file, offline, only, indicator)
    }

    /** The 1-based line of the `@type{key,` that starts the entry [key] in [bibText], or null when there is none. */
    fun lineOf(bibText: String, key: String): Int? {
        val match = Regex("@\\s*[A-Za-z]+\\s*[{(]\\s*" + Regex.escape(key) + "\\s*,").find(bibText) ?: return null
        return bibText.substring(0, match.range.first).count { it == '\n' } + 1
    }
}
