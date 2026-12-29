package io.acadus.mcp

import com.intellij.mcpserver.McpToolset
import com.intellij.mcpserver.annotations.McpDescription
import com.intellij.mcpserver.annotations.McpTool
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.command.WriteCommandAction
import com.intellij.openapi.components.service
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.intellij.openapi.util.TextRange
import com.intellij.openapi.vfs.LocalFileSystem
import io.acadus.engine.ProvenanceGraphService
import io.acadus.engine.kb.KnowledgeBaseException
import io.acadus.engine.kb.SubmissionCheck
import io.acadus.engine.latex.LaTeXLogEntry
import io.acadus.engine.latex.LaTeXPdfSyncService
import io.acadus.engine.latex.LaTeXProjectService
import io.acadus.model.ArtifactKind
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonPrimitive

@Serializable
data class LogEntryInfo(val message: String, val file: String?, val line: Int?)

@Serializable
data class CompileReport(
    val success: Boolean,
    val exitCode: Int,
    val durationMs: Long,
    val rootDocument: String,
    val pdfPath: String?,
    val errors: List<LogEntryInfo>,
    val warnings: List<LogEntryInfo>,
    val warningCount: Int,
    val outputTail: String
)

/** The report of a submission check, in the shape of `acadus-kb submit-check --json`, with the `results` findings added. */
@Serializable
data class SubmissionCheckResult(
    val status: String,
    val venue: JsonElement,
    val project: String,
    val tex: String,
    val files: JsonElement,
    val pdf: JsonElement,
    val warnings: JsonElement,
    val findings: JsonElement,
    val notes: JsonElement,
    val not_checked: JsonElement,
    val summary: JsonElement
)

/** LaTeX-side operations: compiling the manuscript and binding figures in `.tex` files. */
internal class ManuscriptOps(private val project: Project) {

    fun compile(indicator: ProgressIndicator): CompileReport {
        val rootDoc = ReadAction.compute<String?, Exception> {
            project.service<LaTeXProjectService>().findRootDocument()?.let { project.relativize(java.io.File(it.path)) }
        } ?: toolError("No LaTeX root document found (a .tex file with \\documentclass, or a '% !TEX root=' comment).")
        val pdfSync = project.service<LaTeXPdfSyncService>()
        val result = pdfSync.compileBlocking(indicator)
            ?: toolError("A compile is already running; call acadus_compile_manuscript again once it finishes.")
        fun LaTeXLogEntry.info() = LogEntryInfo(message, file, line)
        return CompileReport(
            success = result.success,
            exitCode = result.exitCode,
            durationMs = result.durationMs,
            rootDocument = rootDoc,
            pdfPath = pdfSync.findPdfPath(),
            errors = result.errors.map { it.info() },
            warnings = result.warnings.take(30).map { it.info() },
            warningCount = result.warnings.size,
            // Only worth the tokens when the log parser found nothing to explain the failure.
            outputTail = if (!result.success && result.errors.isEmpty()) (result.stdout + "\n" + result.stderr).tail(3000) else ""
        )
    }

    /** acadus-kb's submission check with the results findings, as Check Before Submission runs it. */
    fun submissionCheck(venue: String?, texFile: String?, offline: Boolean, compile: Boolean, indicator: ProgressIndicator): SubmissionCheckResult {
        val tex = texFile?.let { project.resolveInProject(it) }
        val report = try {
            SubmissionCheck.run(project, venue, tex, offline, compile, indicator).toJson()
        } catch (e: KnowledgeBaseException) {
            toolError(e.message ?: "Check Before Submission failed.")
        }
        fun field(name: String) = report.getValue(name)
        fun string(name: String) = field(name).jsonPrimitive.content
        return SubmissionCheckResult(
            string("status"), field("venue"), string("project"), string("tex"), field("files"), field("pdf"),
            field("warnings"), field("findings"), field("notes"), field("not_checked"), field("summary")
        )
    }

    /** Inserts the `% acadus:figure id=X` anchor above an `\includegraphics` line, as Bind as Figure does. */
    fun bindFigure(texFile: String, line: Int, artifactId: String): BindingInfo {
        project.requireAcadusProject()
        val artifact = project.service<ProvenanceGraphService>().artifactDecl(artifactId)
            ?: toolError("Unknown artifact '$artifactId'. acadus_list_artifacts lists the declared artifacts.")
        if (artifact.kind != ArtifactKind.FIGURE) {
            toolError("'$artifactId' is a value artifact; bind it by writing \\acadusvalue{$artifactId} in the text.")
        }
        val file = project.resolveInProject(texFile)
        if (!file.isFile || file.extension != "tex") toolError("'$texFile' is not an existing .tex file.")
        val vf = LocalFileSystem.getInstance().refreshAndFindFileByIoFile(file) ?: toolError("'$texFile' is not visible to the IDE.")
        val relative = project.relativize(file)

        onEdt {
            val document = FileDocumentManager.getInstance().getDocument(vf) ?: toolError("'$texFile' is not a text file.")
            val index = line - 1
            if (index < 0 || index >= document.lineCount) toolError("Line $line is outside '$texFile' (1 to ${document.lineCount}).")
            val lineText = document.getText(TextRange(document.getLineStartOffset(index), document.getLineEndOffset(index)))
            if (!INCLUDEGRAPHICS.containsMatchIn(lineText)) toolError("Line $line of '$texFile' has no \\includegraphics to bind.")
            if (index > 0) {
                val previous = document.getText(TextRange(document.getLineStartOffset(index - 1), document.getLineEndOffset(index - 1)))
                if (FIGURE_COMMENT.containsMatchIn(previous)) toolError("Line $line of '$texFile' is already bound: $previous")
            }
            val indent = lineText.takeWhile { it == ' ' || it == '\t' }
            WriteCommandAction.runWriteCommandAction(project, "Acadus: Bind Figure", null, {
                document.insertString(document.getLineStartOffset(index), "$indent% acadus:figure id=$artifactId\n")
            })
            FileDocumentManager.getInstance().saveDocument(document)
        }

        project.rebuildGraph()
        return BindingInfo(artifactId, relative, line, null)
    }

    private companion object {
        val INCLUDEGRAPHICS = Regex("""\\includegraphics(?:<[^<>]*>)?(\[.*?])?\{.*?}""")
        val FIGURE_COMMENT = Regex("""%\s*acadus:figure\s+id=""")
    }
}

class AcadusManuscriptToolset : McpToolset {

    @McpTool(name = "acadus_compile_manuscript")
    @McpDescription(
        "Compiles the LaTeX manuscript's root document with the configured engine (latexmk by default) " +
        "and waits for the result: success, errors and warnings with file and line, and the PDF path. " +
        "Records the compile, so the PDF counts as current afterwards."
    )
    suspend fun compileManuscript(): CompileReport =
        acadusTask("Acadus: compiling manuscript") { project, indicator -> ManuscriptOps(project).compile(indicator) }

    @McpTool(name = "acadus_submission_check")
    @McpDescription(
        "Checks the manuscript against a venue's rules before submitting: page limit, margins, font size, anonymity, " +
        "required sections, references, leftovers (TODOs, placeholders, hidden text) and results (values that differ, " +
        "stale results, broken text rules). Each finding names the rule with its link, the file and line or PDF page, " +
        "and is wrong, looks_wrong or could_not_verify. A could_not_verify finding was not tested: do not report it as " +
        "an error. Compiles first when the PDF is out of date. Needs an acadus-kb with the submit-check command."
    )
    suspend fun submissionCheck(
        @McpDescription("Venue id, such as neurips-2026. Default: guessed from the style file the manuscript loads.")
        venue: String? = null,
        @McpDescription("Project-relative path of the main .tex file. Default: the manuscript's root document.")
        texFile: String? = null,
        @McpDescription("Look up the references in the cache only; no network.")
        offline: Boolean = false,
        @McpDescription("Compile first when the PDF is missing or out of date.")
        compile: Boolean = true
    ): SubmissionCheckResult = acadusTask("Acadus: checking before submission") { project, indicator ->
        ManuscriptOps(project).submissionCheck(venue, texFile, offline, compile, indicator)
    }

    @McpTool(name = "acadus_bind_figure")
    @McpDescription(
        "Binds a figure artifact to an existing \\includegraphics line in a .tex file by inserting a " +
        "'% acadus:figure id=X' comment above it, so the figure is tracked for staleness. Value artifacts " +
        "are bound by writing \\acadusvalue{id} in the text instead."
    )
    suspend fun bindFigure(
        @McpDescription("Project-relative path of the .tex file.") texFile: String,
        @McpDescription("1-based line holding the \\includegraphics command.") line: Int,
        @McpDescription("Id of a declared figure artifact.") artifactId: String
    ): BindingInfo = acadusCall { ManuscriptOps(it).bindFigure(texFile, line, artifactId) }
}
