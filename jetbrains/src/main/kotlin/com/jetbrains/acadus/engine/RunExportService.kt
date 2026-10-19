package com.jetbrains.acadus.engine

import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.LocalFileSystem
import com.jetbrains.acadus.adapters.GitHead
import com.jetbrains.acadus.model.ArtifactDecl
import com.jetbrains.acadus.model.Fingerprint
import com.jetbrains.acadus.model.ProducerTest
import com.jetbrains.acadus.model.RunRecord
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.yaml.snakeyaml.Yaml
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
    val script: String,
    val inputs: List<String>,
    val artifacts: List<ArtifactDecl>
)

/** The interpreter of a run without its path, which belongs to one machine. */
@Serializable
data class ExportEnv(
    @SerialName("python_version") val pythonVersion: String? = null,
    @SerialName("deps_hash") val depsHash: String? = null
)

/** The run record's own names, unchanged, plus `in_git` and, for a nested repository, `repo`. */
@Serializable
data class ExportRun(
    @SerialName("run_id") val runId: String,
    @SerialName("exit_code") val exitCode: Int,
    val timestamp: String?,
    @SerialName("duration_ms") val durationMs: Long?,
    @SerialName("env_signature") val envSignature: ExportEnv?,
    @SerialName("timed_out") val timedOut: Boolean,
    val cancelled: Boolean,
    @SerialName("in_git") val inGit: Boolean,
    val repo: String? = null
)

/** A run that cannot be exported; the message says why and what to do. */
class RunExportException(message: String) : Exception(message)

/** An export written to [file]. */
data class ExportedRun(val file: File, val export: RunExport, val bytes: Int)

/**
 * Writes `.acadus/exports/<run id>.json` for a finished run. The export is built from the run
 * record alone: its fingerprint (taken right after the run) and its `tests` declaration (as the
 * manifest had it then), so exporting an earlier run stays true after the producer or the
 * manifest has changed. Only the project's name is read from the current manifest.
 */
class RunExportService(private val project: Project) {

    /** Finds the record of [runId], builds its export, and writes it. Throws [RunExportException]. */
    fun export(runId: String): ExportedRun {
        val base = File(project.basePath ?: throw RunExportException("This project has no base directory on disk."))
        val (record, fileId) = findRecord(base, runId)
        val export = build(declaredProjectName(base), record, fileId, record.tests)
        val text = encode(export)
        val bytes = text.toByteArray(Charsets.UTF_8).size
        if (bytes > MAX_BYTES) throw RunExportException("The export of run '${export.run.runId}' is $bytes bytes, over the $MAX_BYTES-byte limit of the format.")
        val dir = File(base, ".acadus/exports").also { it.mkdirs() }
        val file = File(dir, "${export.run.runId}.json")
        file.writeText(text, Charsets.UTF_8)
        LocalFileSystem.getInstance().refreshAndFindFileByIoFile(file)?.refresh(true, false)
        return ExportedRun(file, export, bytes)
    }

    /** The run record of [runId], for a caller that wants to show what an export will say before writing it. */
    fun loadRecord(runId: String): RunRecord = findRecord(File(project.basePath ?: throw RunExportException("This project has no base directory on disk.")), runId).first

    /** The manifest's top-level `project:` when it has one, else the project root folder's name. */
    private fun declaredProjectName(base: File): String {
        val manifest = File(base, ".acadus/manifest.yaml").takeIf { it.isFile }
        val declared = manifest?.let { runCatching { (Yaml().load<Any?>(it.readText()) as? Map<*, *>)?.get("project") as? String }.getOrNull() }
        return declared?.takeIf { it.isNotBlank() } ?: base.name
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
        /** The size acadus-kb accepts (its `MAX_EXPORT_BYTES`): 1,000,000 bytes, not 2^20. */
        const val MAX_BYTES = 1_000_000

        /** The run export's name rule (a project, producer, artifact, or run id). */
        val NAME = Regex("^[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$")

        private val DRIVE = Regex("^[A-Za-z]:")

        /**
         * Defaults are written, so `exit_code`, `timed_out`, `cancelled`, `in_git`, and `producedDirty`
         * are always there. Absent optional values (a selector, a duration, an interpreter version)
         * are left out, since acadus-kb reads a missing key as "not recorded" and a `null` as noise.
         */
        private val json = Json { prettyPrint = true; encodeDefaults = true; explicitNulls = false }

        fun encode(export: RunExport): String {
            val tree = json.encodeToJsonElement(RunExport.serializer(), export).jsonObject
            // `producedAtCommit` is a required key of the format, and null is its value outside git.
            val fp = tree.getValue("fingerprint").jsonObject
            val ordered = LinkedHashMap<String, JsonElement>()
            for (key in listOf("producerId", "inputsHash", "outputsHash")) fp[key]?.let { ordered[key] = it }
            ordered["producedAtCommit"] = fp["producedAtCommit"] ?: JsonNull
            for (key in listOf("producedAtIso", "producedDirty")) fp[key]?.let { ordered[key] = it }
            val full = LinkedHashMap(tree).also { it["fingerprint"] = JsonObject(ordered) }
            return json.encodeToString(JsonElement.serializer(), JsonObject(full)) + "\n"
        }

        /**
         * The project name for the export: the manifest's `project:` or the project folder's name,
         * with characters outside `A-Za-z0-9._:+-` replaced by `-`, leading characters that are not
         * letters or digits dropped, and at most 128 characters.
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
            val script = relativePath("script", record.script?.takeIf { it.isNotBlank() }
                ?: throw RunExportException("Run '$runId' has no script recorded, so there is nothing to say about what ran. Run the producer again from the IDE."))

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

            val repo = record.repoRoot?.replace('\\', '/')?.takeIf { it.length <= 500 && it.isNotBlank() && !it.startsWith("/") && !DRIVE.containsMatchIn(it) && it.split('/').none { seg -> seg == ".." } }
            val env = record.envSignature?.let { ExportEnv(it.pythonVersion, it.depsHash) }?.takeIf { it.pythonVersion != null || it.depsHash != null }

            if (tests.size > 100) throw RunExportException("The producer declares ${tests.size} tests entries; the format allows 100.")

            return RunExport(
                project = projectName(projectName),
                producer = ExportProducer(record.producerId, script, inputs, artifacts),
                run = ExportRun(
                    runId = runId,
                    exitCode = record.exitCode,
                    timestamp = record.timestamp,
                    durationMs = record.durationMs,
                    envSignature = env,
                    timedOut = record.timedOut,
                    cancelled = record.cancelled,
                    inGit = record.inGit,
                    repo = repo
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
