package com.jetbrains.acadus.implementation

import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption

@Serializable
data class RecordIdea(val idea: String, val version: Int, val kb: String? = null)

@Serializable
data class RecordAgent(@SerialName("job_id") val jobId: String, val engine: String, val model: String?)

@Serializable
data class RecordCheck(val check: String, val status: String, val message: String?)

/**
 * `.acadus/implementations/<id>.json`, format `acadus-implementation/1`, which acadus-exp owns
 * (its `docs/implementations.md`). The file name is `<id>.json`. A running record has a null
 * [headCommit] and a null [endedAt]; a done one has both.
 */
@OptIn(ExperimentalSerializationApi::class)
@Serializable
data class ImplementationRecord(
    @EncodeDefault val format: String = FORMAT,
    val id: String,
    val plan: String,
    val idea: RecordIdea,
    val agent: RecordAgent,
    val branch: String,
    @SerialName("base_commit") val baseCommit: String,
    @SerialName("head_commit") val headCommit: String?,
    val producers: List<String>,
    val checks: List<RecordCheck>,
    val suggestions: List<String> = emptyList(),
    val state: String,
    @SerialName("created_at") val createdAt: String,
    @SerialName("ended_at") val endedAt: String?
) {
    companion object {
        const val FORMAT = "acadus-implementation/1"
        const val RUNNING = "running"
        const val DONE = "done"
        const val FAILED = "failed"
        const val ABANDONED = "abandoned"

        const val CHECK_MANIFEST = "manifest-valid"
        const val CHECK_TESTS = "producer-declares-tests"
        const val CHECK_SMOKE = "smoke-run"

        private val ID = Regex("^impl-[a-z0-9-]+-[a-z0-9]{6}$")
        fun isValidId(id: String) = ID.matches(id)

        private val json = Json { prettyPrint = true; encodeDefaults = true; explicitNulls = true; ignoreUnknownKeys = true }

        fun dir(base: File) = File(base, ".acadus/implementations")
        fun file(base: File, id: String) = File(dir(base), "$id.json")

        fun read(file: File): ImplementationRecord? =
            runCatching { json.decodeFromString(serializer(), file.readText()) }.getOrNull()

        /** Writes the record to `<base>/.acadus/implementations/<id>.json` through a temporary file. */
        fun write(base: File, record: ImplementationRecord): File {
            val target = file(base, record.id)
            target.parentFile.mkdirs()
            val tmp = File(target.parentFile, "${record.id}.json.tmp")
            tmp.writeText(json.encodeToString(serializer(), record) + "\n")
            Files.move(tmp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING)
            return target
        }

        /** All records under [base], newest first by creation time. */
        fun all(base: File): List<ImplementationRecord> =
            dir(base).listFiles { f -> f.name.endsWith(".json") }.orEmpty().mapNotNull { read(it) }.sortedByDescending { it.createdAt }
    }
}
