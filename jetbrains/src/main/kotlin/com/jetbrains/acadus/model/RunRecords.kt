package com.jetbrains.acadus.model

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.longOrNull
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.time.Instant
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit

/** A run record that cannot be read, or a change the lifecycle does not allow. */
class RunRecordException(message: String) : Exception(message)

/**
 * Reads and writes run records of the format in acadus-exp's `docs/run-format.md`: version 1 and
 * 2 in, version 2 out. A reader treats a JSON `null` like an absent key, keeps keys it does not
 * know, and gives a version 1 record the documented defaults. A writer replaces the file atomically.
 */
object RunRecords {
    const val SCHEMA_VERSION = 2
    const val BUILT_IN = "built-in"
    const val ACADUS_EXP = "acadus-exp"

    private val reader = Json { ignoreUnknownKeys = true; coerceInputValues = true }
    private val writer = Json { prettyPrint = true; encodeDefaults = true; explicitNulls = false }

    private val instantFormat = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC)

    /** [at] as `2026-10-31T12:00:00.123Z`, the form every instant of a version 2 record takes. */
    fun instant(at: Instant = Instant.now()): String = instantFormat.format(at.truncatedTo(ChronoUnit.MILLIS))

    private val knownKeys: Set<String> by lazy {
        RunRecord.serializer().descriptor.let { d -> (0 until d.elementsCount).map { d.getElementName(it) }.toSet() } - "extra"
    }

    /** The version a file declares: 1 when it has no `schema_version`. Null for text that is not a record object. */
    fun readVersion(text: String): Int? = runCatching {
        val o = Json.parseToJsonElement(text) as? JsonObject ?: return null
        (o["schema_version"] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.intOrNull ?: 1
    }.getOrNull()

    /**
     * The record in [text], whose file is `<[fileId]>.json` (null when unknown). A record without
     * `schema_version` is version 1 and loads with the defaults of the spec's "Reading a version 1
     * record". Throws [RunRecordException] for an unsupported `schema_version`, a record without
     * `producer_id`, and one with no run id at all.
     */
    fun parse(text: String, fileId: String? = null): RunRecord {
        val root = try {
            Json.parseToJsonElement(text) as? JsonObject ?: throw RunRecordException("a run record is a JSON object")
        } catch (e: RunRecordException) {
            throw e
        } catch (e: Exception) {
            throw RunRecordException("not valid JSON: ${e.message}")
        }
        // A JSON null reads like an absent key.
        val d = JsonObject(root.filterValues { it !is JsonNull })
        val versionElement = d["schema_version"]
        val version = if (versionElement == null) 1 else (versionElement as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull
        if (version != 1 && version != 2) throw RunRecordException("unsupported schema_version ${versionElement}")
        val producer = (d["producer_id"] as? JsonPrimitive)?.takeIf { it.isString }?.content
            ?: throw RunRecordException("the record has no producer_id")
        val runId = (d["run_id"] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotEmpty() } ?: fileId?.takeIf { it.isNotEmpty() }
            ?: throw RunRecordException("the record has no run_id and no file name to stand in for it")

        val extra = d.filterKeys { it !in knownKeys }
        val known = JsonObject(d.filterKeys { it in knownKeys })
        if (version == 2) {
            for (required in listOf("runner", "state", "state_history", "timestamp")) {
                if (required !in root) throw RunRecordException("a version 2 record needs '$required'")
            }
            val state = (d["state"] as? JsonPrimitive)?.contentOrNull
            if (state !in RunState.ALL) throw RunRecordException("'$state' is not a run state")
        }
        val prepared = if (version == 2) known.withKey("run_id", JsonPrimitive(runId)) else version1Defaults(known, runId)
        val record = try {
            reader.decodeFromJsonElement(RunRecord.serializer(), prepared)
        } catch (e: Exception) {
            throw RunRecordException("the record has a field of the wrong type: ${e.message}")
        }
        return record.copy(extra = extra)
    }

    /** The version 1 values of the spec's table, written into [d] so decoding fills in the rest. */
    private fun version1Defaults(d: JsonObject, runId: String): JsonObject {
        val exit = (d["exit_code"] as? JsonPrimitive)?.intOrNull ?: 0
        val timedOut = (d["timed_out"] as? JsonPrimitive)?.contentOrNull == "true"
        val cancelled = (d["cancelled"] as? JsonPrimitive)?.contentOrNull == "true"
        val state = RunState.derive(exit, timedOut, cancelled)
        val timestamp = (d["timestamp"] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotEmpty() }
        val started = timestamp ?: timeFromRunId(runId)
        val duration = (d["duration_ms"] as? JsonPrimitive)?.longOrNull
        val ended = if (timestamp != null && duration != null) parseInstant(timestamp)?.let { instant(it.plusMillis(duration)) } else null
        val historyAt = ended ?: started
        val m = LinkedHashMap(d)
        m["run_id"] = JsonPrimitive(runId)
        m["schema_version"] = JsonPrimitive(SCHEMA_VERSION)
        m["runner"] = JsonPrimitive(BUILT_IN)
        m["exit_code"] = JsonPrimitive(exit)
        m["state"] = JsonPrimitive(state)
        m["fingerprint_version"] = JsonPrimitive(1)
        if (started != null) {
            m["timestamp"] = JsonPrimitive(started)
            m["started_at"] = JsonPrimitive(started)
        }
        if (ended != null) m["ended_at"] = JsonPrimitive(ended)
        m["state_history"] = if (historyAt != null) buildJsonArray {
            add(buildJsonObject { put("state", JsonPrimitive(state)); put("at", JsonPrimitive(historyAt)) })
        } else JsonArray(emptyList())
        m.remove("environment_identity")
        return JsonObject(m)
    }

    private fun JsonObject.withKey(key: String, value: JsonElement) = JsonObject(this + (key to value))

    /** `{kind: bare, identity: "deps=<deps_hash>;python=<python_version>"}` from a version 1 signature, leaving out missing parts; null without either. */
    fun identityFromSignature(sig: EnvSignature?): EnvironmentIdentity? {
        if (sig == null) return null
        val parts = listOfNotNull(
            sig.depsHash?.takeIf { it.isNotEmpty() }?.let { "deps=$it" },
            sig.pythonVersion?.takeIf { it.isNotEmpty() }?.let { "python=$it" }
        )
        return if (parts.isEmpty()) null else EnvironmentIdentity("bare", parts.joinToString(";"))
    }

    private val STAMP_MS = Regex("-(\\d{4}-\\d\\d-\\d\\d)T(\\d\\d)-(\\d\\d)-(\\d\\d)-(\\d{3})(?:-\\d+)?$")
    private val STAMP_S = Regex("-(\\d{4}-\\d\\d-\\d\\d)T(\\d\\d)-(\\d\\d)-(\\d\\d)(?:-\\d+)?$")

    /** The UTC time inside a run id, with or without milliseconds (the old Python helper named files without), as an instant. */
    fun timeFromRunId(runId: String): String? {
        STAMP_MS.find(runId)?.let { m -> m.destructured.let { (d, h, mi, s, ms) -> return "${d}T$h:$mi:$s.${ms}Z" } }
        STAMP_S.find(runId)?.let { m -> m.destructured.let { (d, h, mi, s) -> return "${d}T$h:$mi:$s.000Z" } }
        return null
    }

    /** An ISO-8601 instant as `Instant.toString()` writes it, or a local time without a zone, read as UTC. Null when it is neither. */
    fun parseInstant(text: String): Instant? {
        val t = text.trim()
        return runCatching { Instant.parse(t) }.getOrNull()
            ?: runCatching { OffsetDateTime.parse(t).toInstant() }.getOrNull()
            ?: runCatching { LocalDateTime.parse(t).toInstant(ZoneOffset.UTC) }.getOrNull()
    }

    /** The record as version 2 JSON (four-space-free, two-space indent) with a trailing newline. */
    fun encode(record: RunRecord): String {
        val tree = writer.encodeToJsonElement(RunRecord.serializer(), record) as JsonObject
        val m = LinkedHashMap<String, JsonElement>(tree)
        // No exit code is known while the run is queued or running, or when the command never started.
        if (record.exitCode == null) m.remove("exit_code")
        // `timestamp` is a required key in version 2, though its value may be null.
        m.putIfAbsent("timestamp", JsonNull)
        for ((k, v) in record.extra) m.putIfAbsent(k, v)
        return writer.encodeToString(JsonElement.serializer(), JsonObject(m)) + "\n"
    }

    /**
     * Writes [text] to a temporary file next to [target] and renames it over [target], so a reader
     * sees the old file or the new one and a failure leaves no partial file: the temporary file is
     * removed and the exception passes on.
     */
    fun writeAtomically(target: File, text: String) {
        target.parentFile?.mkdirs()
        val tmp = File.createTempFile(".${target.name}.", ".tmp", target.absoluteFile.parentFile)
        try {
            tmp.writeBytes(text.toByteArray(Charsets.UTF_8))
            Files.move(tmp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
        } catch (e: Throwable) {
            tmp.delete()
            throw e
        }
    }

    /** Writes [record] to [file] atomically. */
    fun write(file: File, record: RunRecord) = writeAtomically(file, encode(record))

    /**
     * [record] after moving to [to] at [at]: the state is appended to `state_history`, `started_at`
     * is set on the first `running`, `ended_at` and `duration_ms` on a terminal state, and
     * `cancelled` on `cancelled`. [exitCode], [timedOut], and [cancelled] replace the record's
     * values first. Throws [RunRecordException] for a move the lifecycle does not allow (including
     * a move to the state the run is in) or a state that contradicts the exit code.
     */
    fun transition(
        record: RunRecord,
        to: String,
        at: Instant = Instant.now(),
        exitCode: Int? = record.exitCode,
        timedOut: Boolean = record.timedOut,
        cancelled: Boolean = record.cancelled
    ): RunRecord {
        if (to !in RunState.ALL) throw RunRecordException("'$to' is not a run state (${RunState.ALL.joinToString(", ")})")
        if (!RunState.canMove(record.state, to)) {
            throw RunRecordException("a run in state '${record.state}' cannot move to '$to'")
        }
        if (to == RunState.FINISHED && ((exitCode ?: 0) != 0 || timedOut || cancelled)) {
            throw RunRecordException("a finished run has exit code 0 and is neither timed out nor cancelled")
        }
        if (to == RunState.FAILED && exitCode == 0 && !timedOut) {
            throw RunRecordException("a failed run has a nonzero exit code, timed out, or never started")
        }
        val stamp = instant(at)
        var next = record.copy(
            state = to,
            stateHistory = record.stateHistory + StateEntry(to, stamp),
            exitCode = exitCode,
            timedOut = timedOut,
            cancelled = cancelled || to == RunState.CANCELLED
        )
        if (to == RunState.RUNNING && next.startedAt == null) next = next.copy(startedAt = stamp)
        if (to in RunState.TERMINAL) {
            val started = next.startedAt?.let { parseInstant(it) }
            next = next.copy(
                endedAt = stamp,
                durationMs = next.durationMs ?: started?.let { maxOf(0L, at.toEpochMilli() - it.toEpochMilli()) }
            )
        }
        return next
    }
}
