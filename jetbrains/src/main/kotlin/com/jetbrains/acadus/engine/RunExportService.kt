package com.jetbrains.acadus.engine

import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.LocalFileSystem
import com.jetbrains.acadus.adapters.GitHead
import com.jetbrains.acadus.model.ArtifactDecl
import com.jetbrains.acadus.model.EnvSignature
import com.jetbrains.acadus.model.Fingerprint
import com.jetbrains.acadus.model.ProducerTest
import com.jetbrains.acadus.model.RunRecord
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File

/** The `acadus-run/1` file: what acadus-kb reads to record a result (see docs/ideation.md in acadus-kb). */
@Serializable
data class RunExport(
    val format: String = RunExportService.FORMAT,
    val project: String,
    val producer: ExportProducer,
    val run: ExportRun,
    val fingerprint: Fingerprint,
    val tests: List<ProducerTest>
)

/** The producer as the manifest names it, as it was at the time of the run. */
@Serializable
data class ExportProducer(
    val id: String,
    val script: String?,
    val inputs: List<String>,
    val artifacts: List<ArtifactDecl>
)

/** The run record's own names, unchanged, plus `in_git`. */
@Serializable
data class ExportRun(
    @SerialName("run_id") val runId: String,
    @SerialName("exit_code") val exitCode: Int,
    val timestamp: String?,
    @SerialName("duration_ms") val durationMs: Long?,
    @SerialName("env_signature") val envSignature: EnvSignature?,
    @SerialName("timed_out") val timedOut: Boolean,
    val cancelled: Boolean,
    @SerialName("in_git") val inGit: Boolean
)

/** A run that cannot be exported; the message says why and what to do. */
class RunExportException(message: String) : Exception(message)

/** An export written to [file]. */
data class ExportedRun(val file: File, val export: RunExport, val bytes: Int)

/**
 * Writes `.acadus/exports/<run id>.json` for a finished run. The export carries the run record's
 * own fingerprint (taken right after the run), so exporting an earlier run stays true after the
 * producer has run again. Only the `tests` declaration is read from the current manifest.
 */
class RunExportService(private val project: Project) {

    /** Finds the record of [runId], builds its export, and writes it. Throws [RunExportException]. */
    fun export(runId: String): ExportedRun {
        val base = File(project.basePath ?: throw RunExportException("This project has no base directory on disk."))
        val (record, fileId) = findRecord(base, runId)
        val tests = declaredTests(base, record.producerId)
        val export = build(project.name, record, fileId, tests)
        val text = encode(export)
        val bytes = text.toByteArray(Charsets.UTF_8).size
        if (bytes > MAX_BYTES) throw RunExportException("The export of run '${export.run.runId}' is $bytes bytes, over the $MAX_BYTES-byte limit of the format.")
        val dir = File(base, ".acadus/exports").also { it.mkdirs() }
        val file = File(dir, "${export.run.runId}.json")
        file.writeText(text, Charsets.UTF_8)
        LocalFileSystem.getInstance().refreshAndFindFileByIoFile(file)?.refresh(true, false)
        return ExportedRun(file, export, bytes)
    }

    /** The `tests` the manifest on disk declares for [producerId]; read from the file so a manifest edited a moment ago counts. */
    private fun declaredTests(base: File, producerId: String): List<ProducerTest> {
        val manifest = File(base, ".acadus/manifest.yaml").takeIf { it.isFile } ?: return emptyList()
        val parsed = runCatching { ArtifactManifestParser(project).parseYamlContent(manifest.readText(), manifest.path) }.getOrNull() ?: return emptyList()
        return parsed.producers.firstOrNull { it.id == producerId }?.tests.orEmpty()
    }

    /** The record whose `run_id` or file name is [runId]; they agree for every run the plugin wrote. */
    private fun findRecord(base: File, runId: String): Pair<RunRecord, String> {
        if (!NAME.matches(runId)) throw RunExportException("'$runId' is not a run id (letters, digits, and . _ : + -).")
        val runsDir = File(base, ".acadus/runs")
        val files = runsDir.listFiles { f -> f.isFile && f.extension == "json" }.orEmpty().sortedBy { it.name }
        for (file in files) {
            val record = runCatching { Json { ignoreUnknownKeys = true }.decodeFromString<RunRecord>(file.readText()) }.getOrNull() ?: continue
            val fileId = file.nameWithoutExtension
            if (fileId == runId || record.runId == runId) return record to fileId
        }
        throw RunExportException("No run '$runId' in .acadus/runs. The Runs tab lists the runs; a run id is the name of its .json file.")
    }

    companion object {
        const val FORMAT = "acadus-run/1"
        const val MAX_BYTES = 1_048_576

        /** The run export's name rule (a project, producer, artifact, or run id). */
        val NAME = Regex("^[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$")

        private val DRIVE = Regex("^[A-Za-z]:")

        /**
         * Every field is written, including defaults and nulls: acadus-kb accepts an absent key as
         * its default, and an explicit file is easier to read and to check against the schema.
         */
        private val json = Json { prettyPrint = true; encodeDefaults = true; explicitNulls = true }

        fun encode(export: RunExport): String = json.encodeToString(export) + "\n"

        /**
         * The project name for the export: the IDE project's name (the folder name unless it was
         * renamed), with characters outside `A-Za-z0-9._:+-` replaced by `-`, a first character
         * that is not a letter or digit dropped, and at most 128 characters.
         */
        fun projectName(raw: String): String {
            val cleaned = raw.trim().replace(Regex("[^A-Za-z0-9._:+-]"), "-").trimStart('.', '_', ':', '+', '-').take(128)
            return cleaned.ifEmpty { "project" }
        }

        /**
         * Builds the export of [record], whose file is `<[fileId]>.json`. Refuses a record without
         * the fingerprint (written before runs recorded it), a path that is absolute or leaves
         * the project, an id outside the name rule, and a commit that is not a full object id.
         */
        fun build(projectName: String, record: RunRecord, fileId: String, tests: List<ProducerTest>): RunExport {
            val runId = record.runId ?: fileId
            requireName("project", projectName(projectName))
            requireName("run id", runId)
            requireName("producer id", record.producerId)
            val inputsHash = record.inputsHash?.takeIf { it.isNotBlank() }
                ?: throw RunExportException("Run '$runId' has no fingerprint (it was recorded before runs kept one, or the hashes could not be computed). Run the producer again, then export that run.")
            if (inputsHash.length > 256) throw RunExportException("Run '$runId' has an inputs hash longer than 256 characters.")

            val artifacts = record.artifacts.map { a ->
                requireName("artifact id", a.id)
                a.copy(path = relativePath("artifact '${a.id}' path", a.path))
            }
            if (artifacts.size > 200) throw RunExportException("Run '$runId' declares ${artifacts.size} artifacts; the format allows 200.")
            if (record.inputs.size > 1000) throw RunExportException("Run '$runId' declares ${record.inputs.size} inputs; the format allows 1000.")
            val inputs = record.inputs.map { relativePath("input", it) }
            val script = record.script?.let { relativePath("script", it) }

            val commit = when {
                !record.inGit -> null
                record.producedAtCommit == null -> {
                    if (!record.producedDirty) {
                        throw RunExportException("Run '$runId' has no commit and a clean tree: commit the project once and run the producer again.")
                    }
                    null
                }
                else -> GitHead.normalize(record.producedAtCommit)
                    ?: throw RunExportException("Run '$runId' records '${record.producedAtCommit}' as its commit, which is not a full object id (40 or 64 lower-case hex characters).")
            }
            val declared = artifacts.mapTo(mutableSetOf()) { it.id }
            val outputs = record.outputsHash.filterKeys { it in declared }

            if (tests.size > 100) throw RunExportException("The producer declares ${tests.size} tests entries; the format allows 100.")

            return RunExport(
                project = projectName(projectName),
                producer = ExportProducer(record.producerId, script, inputs, artifacts),
                run = ExportRun(
                    runId = runId,
                    exitCode = record.exitCode,
                    timestamp = record.timestamp,
                    durationMs = record.durationMs,
                    envSignature = record.envSignature,
                    timedOut = record.timedOut,
                    cancelled = record.cancelled,
                    inGit = record.inGit
                ),
                fingerprint = Fingerprint(
                    producerId = record.producerId,
                    inputsHash = inputsHash,
                    outputsHash = outputs,
                    producedAtCommit = commit,
                    producedAtIso = record.producedAt,
                    producedDirty = record.producedDirty
                ),
                tests = tests
            )
        }

        private fun requireName(what: String, value: String) {
            if (!NAME.matches(value)) throw RunExportException("The $what '$value' is not allowed in an export (1 to 128 letters, digits, and . _ : + -, starting with a letter or digit).")
        }

        /** [path] with forward slashes, refused when absolute, on a drive, empty, too long, or with a `..` segment. */
        private fun relativePath(what: String, path: String): String {
            val p = path.replace('\\', '/')
            if (p.isBlank() || p.length > 500) throw RunExportException("The $what '$path' is empty or longer than 500 characters.")
            if (p.startsWith("/") || DRIVE.containsMatchIn(p)) {
                throw RunExportException("The $what '$path' is an absolute path. An export holds paths relative to the project root, so a script or output outside the project cannot be exported.")
            }
            if (p.split('/').any { it == ".." }) throw RunExportException("The $what '$path' leaves the project with '..'.")
            return p
        }
    }
}
