package com.jetbrains.acadus.mcp

import com.intellij.mcpserver.McpToolset
import com.intellij.mcpserver.annotations.McpDescription
import com.intellij.mcpserver.annotations.McpTool
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.engine.RunExportException
import com.jetbrains.acadus.engine.RunExportService
import com.jetbrains.acadus.engine.kb.KnowledgeBaseException
import com.jetbrains.acadus.engine.kb.KnowledgeBaseService
import kotlinx.serialization.Serializable

@Serializable
data class RunExportTestInfo(val kb: String?, val idea: String, val version: Int)

@Serializable
data class RunExportInfo(
    /** Project-relative path of the written file, with forward slashes. */
    val path: String,
    val format: String,
    val bytes: Int,
    val project: String,
    val producerId: String,
    val runId: String,
    val exitCode: Int,
    val succeeded: Boolean,
    val inGit: Boolean,
    /** The full commit the run was made at, null outside git or before the first commit. */
    val commit: String?,
    val dirty: Boolean,
    val artifacts: List<String>,
    /** The idea versions the run record carries (the manifest's `tests` when the run started); empty when none. */
    val tests: List<RunExportTestInfo>
)

@Serializable
data class RecordResultInfo(
    val success: Boolean,
    /** False when the project's knowledge base connection (or acadus-kb version) cannot take a result; [message] says why. */
    val supported: Boolean,
    val message: String,
    /** Project-relative path of the export that was recorded. */
    val exportPath: String? = null,
    /** The recorded result's id, from acadus-kb. */
    val resultId: String? = null,
    /** acadus-kb's own JSON answer on one line: the result and the status proposal it filed. */
    val acadusKbResult: String? = null
)

/** Exporting a run for acadus-kb and recording what it showed as a result on an idea version. */
internal class IdeationOps(private val project: Project) {

    private val kb get() = KnowledgeBaseService.getInstance(project)

    fun exportRun(runId: String): RunExportInfo {
        project.requireAcadusProject()
        val exported = guarded { RunExportService(project).export(runId.trim()) }
        val e = exported.export
        return RunExportInfo(
            path = project.relativize(exported.file).replace('\\', '/'),
            format = e.format,
            bytes = exported.bytes,
            project = e.project,
            producerId = e.producer.id,
            runId = e.run.runId,
            exitCode = e.run.exitCode,
            succeeded = e.run.exitCode == 0 && !e.run.timedOut && !e.run.cancelled,
            inGit = e.run.inGit,
            commit = e.fingerprint.producedAtCommit,
            dirty = e.fingerprint.producedDirty,
            artifacts = e.producer.artifacts.map { it.id },
            tests = e.tests.map { RunExportTestInfo(it.kb, it.idea, it.version) }
        )
    }

    /** Checks the arguments, exports the run again so the file is current, and runs `acadus-kb ideation result add`. */
    fun recordResult(runId: String, outcome: String, statement: String, tests: String, indicator: ProgressIndicator?): RecordResultInfo {
        project.requireAcadusProject()
        val cleanOutcome = outcome.trim().lowercase()
        if (cleanOutcome !in OUTCOMES) toolError("Unknown outcome '$outcome'. Use one of: ${OUTCOMES.joinToString(", ")}.")
        if (statement.isBlank()) toolError("Pass the statement: what the run showed, in a person's words.")
        val cleanTests = tests.trim()
        if (cleanTests.isNotEmpty() && !TESTS.matches(cleanTests)) {
            toolError("'tests' is <idea id>@<version>, for example idea-trust-calibration-probe-k3x5q2@2, or acadus-kb:<kb id>/<idea id>@<version>.")
        }

        // The connection and the installed acadus-kb decide before anything is written.
        kb.recordResultProblem()?.let { return RecordResultInfo(success = false, supported = false, message = it) }

        val exported = guarded { RunExportService(project).export(runId.trim()) }
        val path = project.relativize(exported.file).replace('\\', '/')
        val res = try {
            kb.recordResult(exported.file, cleanOutcome, statement.trim(), cleanTests.ifEmpty { null }, indicator)
        } catch (e: KnowledgeBaseException) {
            toolError(e.message ?: "Recording the result failed.")
        }
        if (!res.ok) return RecordResultInfo(success = false, supported = true, message = res.failureMessage(), exportPath = path)
        val result = res.json?.get("result") as? kotlinx.serialization.json.JsonObject
        val id = (result?.get("id") as? kotlinx.serialization.json.JsonPrimitive)?.content
        return RecordResultInfo(
            success = true,
            supported = true,
            message = if (id != null) "Recorded $id." else "Recorded the result.",
            exportPath = path,
            resultId = id,
            acadusKbResult = res.stdout.lines().lastOrNull { it.isNotBlank() }?.trim()
        )
    }

    /**
     * What the confirmation prompt says: the run, the idea version(s) the result will test (the
     * `tests` argument, else the record's declaration), and that a status proposal follows. Refuses
     * an unknown run before anything is asked.
     */
    fun confirmationDetails(runId: String, outcome: String, statement: String, tests: String): String {
        project.requireAcadusProject()
        val record = guarded { RunExportService(project).loadRecord(runId.trim()) }
        val versions = tests.trim().ifEmpty {
            record.tests.joinToString(", ") { "${it.idea}@${it.version}" }.ifEmpty { "the idea version the export names (none is declared)" }
        }
        return "An AI agent wants to record the run '${runId.trim()}' as a '$outcome' result testing $versions in the knowledge base: $statement\n" +
            "acadus-kb will file a status proposal for a person to decide; the idea's status is not changed."
    }

    private fun <T> guarded(block: () -> T): T = try {
        block()
    } catch (e: RunExportException) {
        toolError(e.message ?: "The run could not be exported.")
    }

    companion object {
        internal val OUTCOMES = listOf("supports", "contradicts", "mixed", "inconclusive")
        /** What `acadus-kb ideation result add --tests` accepts: the short form, or the long form with the knowledge base's id. */
        private val TESTS = Regex("^(acadus-kb:kb-[0-9a-hjkmnp-tv-z]{26}/)?idea-[a-z0-9-]+-[a-z2-7]{6}@[1-9][0-9]*$")
    }
}

class AcadusIdeationToolset : McpToolset {

    @McpTool(name = "acadus_export_run")
    @McpDescription(
        "Writes the export of a finished run for acadus-kb to .acadus/exports/<run id>.json, in the " +
        "acadus-run/1 format: the producer, the run, the fingerprint taken right after the run (the " +
        "inputs and outputs hashes, the full commit, whether the tree was dirty), and the idea " +
        "versions the producer's manifest listed under tests when the run started. Paths are relative to the project. A run " +
        "recorded before runs kept a fingerprint, or whose script or output lies outside the project, " +
        "is refused with the reason. Writes one file inside the project and changes nothing else."
    )
    suspend fun exportRun(
        @McpDescription("The run id: the runId acadus_list_runs returns.") runId: String
    ): RunExportInfo = acadusCall { IdeationOps(it).exportRun(runId) }

    @McpTool(name = "acadus_record_result")
    @McpDescription(
        "Records what a run showed about a version of an idea in the project's acadus-kb knowledge " +
        "base: exports the run if needed, then runs acadus-kb ideation result add. acadus-kb files a " +
        "status proposal for a person to approve and never changes an idea's status. The outcome and " +
        "the statement are the user's findings, so ask the user before choosing them. Needs a " +
        "knowledge base in a local folder with the ideation extension enabled; for another connection " +
        "supported is false and the message says why. Returns the result id and acadus-kb's answer. " +
        "A failed run is refused by acadus-kb. The IDE asks the user first unless MCP brave mode is on."
    )
    suspend fun recordResult(
        @McpDescription("The run id: the runId acadus_list_runs returns.") runId: String,
        @McpDescription("supports, contradicts, mixed, or inconclusive.") outcome: String,
        @McpDescription("What the run showed, in a person's words. A line cannot start with '## '.") statement: String,
        @McpDescription("The idea version tested, as <idea id>@<version> or acadus-kb:<kb id>/<idea id>@<version>. Leave empty when the run's record names exactly one.") tests: String = ""
    ): RecordResultInfo {
        val details = acadusCall { IdeationOps(it).confirmationDetails(runId, outcome, statement, tests) }
        confirmWithUser("Acadus: record a result in the knowledge base", details)
        return acadusTask("Acadus: recording a result") { project, indicator ->
            IdeationOps(project).recordResult(runId, outcome, statement, tests, indicator)
        }
    }
}
