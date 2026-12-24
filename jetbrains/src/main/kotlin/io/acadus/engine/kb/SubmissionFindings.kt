package io.acadus.engine.kb

import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import io.acadus.adapters.kb.SubmissionReport
import java.io.File

/**
 * The findings of the last submission check, for the editor. Each keeps the line's text as it was then, so
 * a finding disappears when its line is edited. Nothing is stored on disk.
 */
@Service(Service.Level.PROJECT)
class SubmissionFindings {

    data class Marked(val line: Int, val text: String, val label: String, val message: String)

    @Volatile
    private var byFile: Map<String, List<Marked>> = emptyMap()

    fun set(report: SubmissionReport) {
        byFile = report.findings
            .filter { it.file != null && it.line != null }
            .groupBy { File(report.project, it.file!!).canonicalPath }
            .mapValues { (path, findings) ->
                val lines = runCatching { File(path).readLines() }.getOrDefault(emptyList())
                findings.mapNotNull { f -> lines.getOrNull(f.line!! - 1)?.let { Marked(f.line, it, f.label, f.message) } }
            }
    }

    /** The findings of the file at [path]. */
    fun of(path: String): List<Marked> = if (byFile.isEmpty()) emptyList() else byFile[File(path).canonicalPath].orEmpty()

    companion object {
        fun getInstance(project: Project): SubmissionFindings = project.service()
    }
}
