package com.jetbrains.acadus.engine

import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.LocalFileSystem
import com.jetbrains.acadus.adapters.GitHead
import com.jetbrains.acadus.model.ArtifactDecl
import com.jetbrains.acadus.model.ProducerTest
import com.jetbrains.acadus.model.RunRecord
import com.jetbrains.acadus.model.RunRecords
import com.jetbrains.acadus.model.RunState
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.yaml.snakeyaml.Yaml
import java.io.File

/** The export format versions the plugin writes. */
enum class ExportVersion(val format: String) {
    /** The first format: what acadus-kb before its `/2` support reads. */
    V1("acadus-run/1"),
    /** A superset of [V1]: the run's runner, state, environment, and params, and the fingerprint's version and patch hash (`docs/run-format.md` in acadus-exp). */
    V2("acadus-run/2");

    companion object {
        fun ofFormat(format: String): ExportVersion? = entries.firstOrNull { it.format == format }
    }
}

/**
 * The `acadus-run` file: what acadus-kb reads to record a result (see docs/ideation.md in
 * acadus-kb and `docs/run-format.md` in acadus-exp). An `/1` export leaves out the keys that
 * only `/2` has, which are null here.
 */
@Serializable
data class RunExport(
    val format: String = RunExportService.FORMAT,
    val project: String,
    val producer: ExportProducer,
    val run: ExportRun,
    val fingerprint: ExportFingerprint,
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

/** `{kind, identity}` of a run's environment; the record's `details` never leave the project. */
@Serializable
data class ExportEnvironment(val kind: String, val identity: String)

/**
 * The run record's own names, unchanged, plus `in_git` and, for a nested repository, `repo`. The
 * keys from [runner] on are `/2` only.
 */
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
    val repo: String? = null,
    val runner: String? = null,
    val state: String? = null,
    @SerialName("experiment_id") val experimentId: String? = null,
    @SerialName("environment_identity") val environmentIdentity: ExportEnvironment? = null,
    /** Only the target's name and the kind of its host, scheduler, and environment. */
    val target: JsonObject? = null,
    val params: JsonObject? = null,
    val seed: Long? = null
)

/** What makes the run checkable without the project; `fingerprintVersion` and `patchHash` are `/2` only. */
@Serializable
data class ExportFingerprint(
    val producerId: String,
    val inputsHash: String,
    val outputsHash: Map<String, String>,
    val producedAtCommit: String?,
    val producedAtIso: String?,
    val producedDirty: Boolean = false,
    val fingerprintVersion: Int? = null,
    val patchHash: String? = null
)

/** A run that cannot be exported; the message says why and what to do, [code] is the stable reason (see [ExportRefusal]). */
class RunExportException(message: String, val code: String = ExportRefusal.UNKNOWN) : Exception(message)

/** The stable codes of a refused export, as `docs/run-format.md` lists them, plus the two for a run id that names nothing. */
object ExportRefusal {
    const val INVALID_NAME = "invalid-name"
    const val NOT_FINISHED = "not-finished"
    const val NO_FINGERPRINT = "no-fingerprint"
    const val INPUTS_HASH_TOO_LONG = "inputs-hash-too-long"
    const val PATH_INVALID = "path-invalid"
    const val PATH_ABSOLUTE = "path-absolute"
    const val PATH_ESCAPES = "path-escapes"
    const val TOO_MANY_ARTIFACTS = "too-many-artifacts"
    const val TOO_MANY_INPUTS = "too-many-inputs"
    const val NO_SCRIPT = "no-script"
    const val NO_COMMIT_CLEAN_TREE = "no-commit-clean-tree"
    const val BAD_COMMIT = "bad-commit"
    const val TOO_MANY_TESTS = "too-many-tests"
    const val TOO_LARGE = "too-large"

    /** Not in the format: the run id names no readable record, or the project has no folder on disk. */
    const val NO_SUCH_RUN = "no-such-run"
    const val UNKNOWN = "unknown"
}

/** An export written to [file]. */
data class ExportedRun(val file: File, val export: RunExport, val bytes: Int)

/**
 * Writes `.acadus/exports/<run id>.json` for a finished run. The export is built from the run
 * record alone: its fingerprint (taken right after the run) and its `tests` declaration (as the
 * manifest had it then), so exporting an earlier run stays true after the producer or the
 * manifest has changed. Only the project's name is read from the current manifest.
 */
class RunExportService(private val project: Project) {

    /**
     * Finds the record of [runId], builds its export in [version], and writes it atomically. Throws
     * [RunExportException], whose `code` is the refusal's stable reason.
     */
    fun export(runId: String, version: ExportVersion = ExportVersion.V2): ExportedRun {
        val base = File(project.basePath ?: throw RunExportException("This project has no base directory on disk.", ExportRefusal.NO_SUCH_RUN))
        val (record, fileId) = findRecord(base, runId)
        val export = build(declaredProjectName(base), record, fileId, record.tests, version)
        val text = encodeWithinLimit(export)
        val bytes = text.toByteArray(Charsets.UTF_8).size
        val dir = File(base, ".acadus/exports").also { it.mkdirs() }
        val file = File(dir, "${export.run.runId}.json")
        RunRecords.writeAtomically(file, text)
        LocalFileSystem.getInstance().refreshAndFindFileByIoFile(file)?.refresh(true, false)
        return ExportedRun(file, export, bytes)
    }

    /** The run record of [runId], for a caller that wants to show what an export will say before writing it. */
    fun loadRecord(runId: String): RunRecord = findRecord(File(project.basePath ?: throw RunExportException("This project has no base directory on disk.", ExportRefusal.NO_SUCH_RUN)), runId).first

    /** The manifest's top-level `project:` when it has one, else the project root folder's name. */
    private fun declaredProjectName(base: File): String {
        val manifest = File(base, ".acadus/manifest.yaml").takeIf { it.isFile }
        val declared = manifest?.let { runCatching { (Yaml().load<Any?>(it.readText()) as? Map<*, *>)?.get("project") as? String }.getOrNull() }
        return declared?.takeIf { it.isNotBlank() } ?: base.name
    }

    /** The record whose `run_id` or file name is [runId]; they agree for every run the plugin wrote. */
    private fun findRecord(base: File, runId: String): Pair<RunRecord, String> {
        if (!NAME.matches(runId)) throw RunExportException("'$runId' is not a run id (letters, digits, and . _ : + -).", ExportRefusal.INVALID_NAME)
        val runsDir = File(base, ".acadus/runs")
        val files = runsDir.listFiles { f -> f.isFile && f.extension == "json" }.orEmpty().sortedBy { it.name }
        for (file in files) {
            val fileId = file.nameWithoutExtension
            val record = runCatching { RunRecords.parse(file.readText(), fileId) }.getOrNull() ?: continue
            if (fileId == runId || record.runId == runId) return record to fileId
        }
        throw RunExportException("No run '$runId' in .acadus/runs. The Runs tab lists the runs; a run id is the name of its .json file.", ExportRefusal.NO_SUCH_RUN)
    }

    companion object {
        /** The newest format the plugin writes; see [ExportVersion]. */
        const val FORMAT = "acadus-run/2"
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

        /** The export as UTF-8 JSON text with a four-space indent and a trailing newline. */
        fun encode(export: RunExport): String {
            val tree = json.encodeToJsonElement(RunExport.serializer(), export).jsonObject
            // `producedAtCommit` is a required key of the format, and null is its value outside git.
            val fp = tree.getValue("fingerprint").jsonObject
            val ordered = LinkedHashMap<String, JsonElement>()
            for (key in listOf("producerId", "inputsHash", "outputsHash")) fp[key]?.let { ordered[key] = it }
            ordered["producedAtCommit"] = fp["producedAtCommit"] ?: JsonNull
            for (key in listOf("producedAtIso", "producedDirty", "fingerprintVersion", "patchHash")) fp[key]?.let { ordered[key] = it }
            val full = LinkedHashMap(tree).also { it["fingerprint"] = JsonObject(ordered) }
            return json.encodeToString(JsonElement.serializer(), JsonObject(full)) + "\n"
        }

        /** [encode], refused with `too-large` when the text is over [MAX_BYTES] bytes. */
        fun encodeWithinLimit(export: RunExport): String {
            val text = encode(export)
            val bytes = text.toByteArray(Charsets.UTF_8).size
            if (bytes > MAX_BYTES) {
                throw RunExportException("The export of run '${export.run.runId}' is $bytes bytes, over the $MAX_BYTES-byte limit of the format.", ExportRefusal.TOO_LARGE)
            }
            return text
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
         * Builds the export of [record] in [version], whose file is `<[fileId]>.json`. The checks run
         * in the order of `docs/run-format.md`, and the first to fail throws a [RunExportException]
         * with that refusal's code: an id outside the name rule, a run that has not finished, a record
         * without the fingerprint (written before runs recorded it), a path that is absolute or
         * leaves the project, too many artifacts, inputs, or tests, no script, and a commit that is
         * missing from a clean tree or is not a full object id.
         */
        fun build(
            projectName: String,
            record: RunRecord,
            fileId: String,
            tests: List<ProducerTest>,
            version: ExportVersion = ExportVersion.V2
        ): RunExport {
            val runId = record.runId ?: fileId
            requireName("project", projectName(projectName))
            requireName("run id", runId)
            requireName("producer id", record.producerId)
            if (record.state !in RunState.TERMINAL) {
                throw RunExportException("Run '$runId' is ${record.state}; only a finished, failed, or cancelled run can be exported.", ExportRefusal.NOT_FINISHED)
            }
            val inputsHash = record.inputsHash?.takeIf { it.isNotBlank() }
                ?: throw RunExportException("Run '$runId' has no fingerprint (it was recorded before runs kept one, or the hashes could not be computed). Run the producer again, then export that run.", ExportRefusal.NO_FINGERPRINT)
            if (inputsHash.length > 256) throw RunExportException("Run '$runId' has an inputs hash longer than 256 characters.", ExportRefusal.INPUTS_HASH_TOO_LONG)

            val artifacts = record.artifacts.map { a ->
                requireName("artifact id", a.id)
                a.copy(path = relativePath("artifact '${a.id}' path", a.path))
            }
            if (artifacts.size > 200) throw RunExportException("Run '$runId' declares ${artifacts.size} artifacts; the format allows 200.", ExportRefusal.TOO_MANY_ARTIFACTS)
            if (record.inputs.size > 1000) throw RunExportException("Run '$runId' declares ${record.inputs.size} inputs; the format allows 1000.", ExportRefusal.TOO_MANY_INPUTS)
            val inputs = record.inputs.map { relativePath("input", it) }
            val script = relativePath("script", record.script?.takeIf { it.isNotBlank() }
                ?: throw RunExportException("Run '$runId' has no script recorded, so there is nothing to say about what ran. Run the producer again from the IDE.", ExportRefusal.NO_SCRIPT))

            val commit = when {
                !record.inGit -> null
                record.producedAtCommit == null -> {
                    if (!record.producedDirty) {
                        throw RunExportException("Run '$runId' has no commit and a clean tree: commit the project once and run the producer again.", ExportRefusal.NO_COMMIT_CLEAN_TREE)
                    }
                    null
                }
                else -> GitHead.normalize(record.producedAtCommit)
                    ?: throw RunExportException("Run '$runId' records '${record.producedAtCommit}' as its commit, which is not a full object id (40 or 64 lower-case hex characters).", ExportRefusal.BAD_COMMIT)
            }
            if (tests.size > 100) throw RunExportException("The producer declares ${tests.size} tests entries; the format allows 100.", ExportRefusal.TOO_MANY_TESTS)

            val declared = artifacts.mapTo(mutableSetOf()) { it.id }
            val outputs = record.outputsHash.filterKeys { it in declared }

            val repo = record.repoRoot?.replace('\\', '/')?.takeIf { it.length <= 500 && it.isNotBlank() && !it.startsWith("/") && !DRIVE.containsMatchIn(it) && it.split('/').none { seg -> seg == ".." } }
            val env = record.envSignature?.let { ExportEnv(it.pythonVersion, it.depsHash) }?.takeIf { it.pythonVersion != null || it.depsHash != null }
            val v2 = version == ExportVersion.V2

            return RunExport(
                format = version.format,
                project = projectName(projectName),
                producer = ExportProducer(record.producerId, script, inputs, artifacts),
                run = ExportRun(
                    runId = runId,
                    exitCode = record.exitCode ?: 0,
                    timestamp = record.timestamp,
                    durationMs = record.durationMs,
                    envSignature = env,
                    timedOut = record.timedOut,
                    cancelled = record.cancelled,
                    inGit = record.inGit,
                    repo = repo,
                    runner = record.runner.takeIf { v2 },
                    state = record.state.takeIf { v2 },
                    experimentId = record.experimentId.takeIf { v2 },
                    environmentIdentity = record.environmentIdentity?.takeIf { v2 && it.kind.isNotEmpty() && it.identity.isNotEmpty() }
                        ?.let { ExportEnvironment(it.kind, it.identity) },
                    target = record.target?.takeIf { v2 }?.let { targetSummary(it) }?.takeIf { it.isNotEmpty() },
                    params = record.params?.takeIf { v2 && it.isNotEmpty() },
                    seed = record.seed.takeIf { v2 }
                ),
                fingerprint = ExportFingerprint(
                    producerId = record.producerId,
                    inputsHash = inputsHash,
                    outputsHash = outputs,
                    producedAtCommit = commit,
                    producedAtIso = record.producedAt,
                    producedDirty = record.producedDirty,
                    fingerprintVersion = record.fingerprintVersion.takeIf { v2 },
                    patchHash = record.patchHash?.takeIf { v2 && it.isNotEmpty() }
                ),
                tests = tests
            )
        }

        /** The target without host names, paths, images, or settings: its name and the kind of its host, scheduler, and environment. */
        fun targetSummary(target: JsonObject): JsonObject {
            val out = LinkedHashMap<String, JsonElement>()
            (target["name"] as? JsonPrimitive)?.takeIf { it.isString && it.content.isNotEmpty() }?.let { out["name"] = it }
            for (part in listOf("host", "scheduler", "environment")) {
                val kind = ((target[part] as? JsonObject)?.get("kind") as? JsonPrimitive)?.takeIf { it.isString && it.content.isNotEmpty() } ?: continue
                out[part] = JsonObject(mapOf("kind" to kind))
            }
            return JsonObject(out)
        }

        private fun requireName(what: String, value: String) {
            if (!NAME.matches(value)) {
                throw RunExportException("The $what '$value' is not allowed in an export (1 to 128 letters, digits, and . _ : + -, starting with a letter or digit).", ExportRefusal.INVALID_NAME)
            }
        }

        /** [path] with forward slashes, refused when absolute, on a drive, empty, too long, or with a `..` segment. */
        private fun relativePath(what: String, path: String): String {
            val p = path.replace('\\', '/')
            if (p.isBlank() || p.length > 500) throw RunExportException("The $what '$path' is empty or longer than 500 characters.", ExportRefusal.PATH_INVALID)
            if (p.startsWith("/") || DRIVE.containsMatchIn(p)) {
                throw RunExportException("The $what '$path' is an absolute path. An export holds paths relative to the project root, so a script or output outside the project cannot be exported.", ExportRefusal.PATH_ABSOLUTE)
            }
            if (p.split('/').any { it == ".." }) throw RunExportException("The $what '$path' leaves the project with '..'.", ExportRefusal.PATH_ESCAPES)
            return p
        }
    }
}
