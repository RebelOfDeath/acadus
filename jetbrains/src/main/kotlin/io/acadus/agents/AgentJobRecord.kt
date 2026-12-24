package io.acadus.agents

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/**
 * What `.acadus/agent-jobs/<job id>.json` holds about one job. It names the role, engine, model and
 * prompt template, and the outcome. It leaves out the prompts (they can quote the manuscript),
 * the engine's reply, MCP server environments, and every key or token.
 */
@Serializable
data class AgentJobRecord(
    val schema: String = "acadus-agent-job/1",
    val id: String,
    val role: String,
    val kind: String,
    val engine: String,
    val model: String? = null,
    val promptTemplateId: String? = null,
    val promptTemplateVersion: Int? = null,
    val permissionProfile: String,
    val workspace: String? = null,
    val mcpServers: List<String> = emptyList(),
    val status: String,
    val startedAt: String,
    val finishedAt: String,
    val durationMs: Long,
    val inputTokens: Long? = null,
    val outputTokens: Long? = null,
    val cacheReadTokens: Long? = null,
    val cacheCreationTokens: Long? = null,
    val costUsd: Double? = null,
    val turns: Int? = null,
    val changedFiles: List<String>? = null,
    val transcript: String? = null,
    val error: String? = null
) {
    companion object {
        private val json = Json { prettyPrint = true; encodeDefaults = true; explicitNulls = false }

        /** Replaces every occurrence of a non-blank secret in [text] with `***`. */
        fun redact(text: String?, secrets: Collection<String>): String? {
            var result = text ?: return null
            for (secret in secrets) if (secret.isNotBlank()) result = result.replace(secret, "***")
            return result
        }

        /** Writes [record] to `<dir>/<id>.json` through a temporary file, so a reader never sees half a record. */
        fun write(dir: File, record: AgentJobRecord): File {
            dir.mkdirs()
            val target = File(dir, "${record.id}.json")
            val tmp = File(dir, "${record.id}.json.tmp")
            tmp.writeText(json.encodeToString(serializer(), record) + "\n")
            Files.move(tmp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING)
            return target
        }
    }
}
