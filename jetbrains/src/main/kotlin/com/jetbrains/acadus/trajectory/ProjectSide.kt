package com.jetbrains.acadus.trajectory

import com.jetbrains.acadus.adapters.exp.ExpTest
import com.jetbrains.acadus.implementation.ImplementationRecord
import com.jetbrains.acadus.implementation.Plan
import com.jetbrains.acadus.model.ProducerTest
import com.jetbrains.acadus.model.RunRecords
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import org.yaml.snakeyaml.Yaml
import java.io.File
import java.time.Instant

/** An experiment file that tests the idea, with the little the timeline needs from it and from its state file. */
data class ExperimentFact(
    val id: String,
    /** Project-relative path of `.acadus/experiments/<id>.yaml`. */
    val path: String,
    val tests: List<ExpTest>,
    val at: Instant?,
    val atText: String,
    val producer: String?,
    val planned: Int?,
    val finished: Int,
    val runs: Int
)

/** A run record that names the idea in its `tests`. */
data class RunFact(
    val runId: String,
    val producerId: String,
    val at: Instant?,
    val atText: String,
    val state: String,
    val exitCode: Int?,
    val experimentId: String?,
    val tests: List<ProducerTest>,
    val commit: String?,
    val params: String?,
    val seed: Long?
) {
    /** The run `acadus-exp experiment aggregate` records for an experiment's summary. */
    val isAggregate: Boolean get() = producerId.endsWith("-aggregate")
}

/** Everything the project holds about one idea, whatever its version. */
data class ProjectSide(
    val plans: List<Plan> = emptyList(),
    val implementations: List<ImplementationRecord> = emptyList(),
    val experiments: List<ExperimentFact> = emptyList(),
    val runs: List<RunFact> = emptyList()
) {
    val isEmpty: Boolean get() = plans.isEmpty() && implementations.isEmpty() && experiments.isEmpty() && runs.isEmpty()
}

/**
 * Reads plans, implementation records, experiments, and run records from the project's files with plain
 * file access (no acadus-exp, no IDE index), and keeps what names the idea. A file that cannot be read is skipped.
 */
object ProjectSideReader {

    private val json = Json { ignoreUnknownKeys = true }

    fun read(base: File, ideaId: String): ProjectSide {
        val runs = readRuns(base, ideaId)
        return ProjectSide(
            plans = readPlans(base, ideaId),
            implementations = ImplementationRecord.all(base).filter { it.idea.idea == ideaId },
            experiments = readExperiments(base, ideaId, allExperimentRuns(base)),
            runs = runs
        )
    }

    private fun readPlans(base: File, ideaId: String): List<Plan> =
        File(base, ".acadus/plans").listFiles { f -> f.name.endsWith(".md") }.orEmpty().sortedBy { it.name }
            .mapNotNull { runCatching { Plan.parse(it.readText()) }.getOrNull() }
            .filter { it.idea.idea == ideaId }

    /** `experiment id` to the run records that carry it: (run id, state, instant text). Aggregates are not counted as runs. */
    private fun allExperimentRuns(base: File): Map<String, List<Triple<String, String, String?>>> {
        val out = mutableMapOf<String, MutableList<Triple<String, String, String?>>>()
        File(base, ".acadus/runs").listFiles { f -> f.name.endsWith(".json") }.orEmpty().forEach { f ->
            val text = runCatching { f.readText() }.getOrNull() ?: return@forEach
            if ("\"experiment_id\"" !in text) return@forEach
            val r = runCatching { RunRecords.parse(text, f.nameWithoutExtension) }.getOrNull() ?: return@forEach
            val exp = r.experimentId ?: return@forEach
            if (r.producerId.endsWith("-aggregate")) return@forEach
            out.getOrPut(exp) { mutableListOf() } += Triple(r.runId ?: f.nameWithoutExtension, r.state, r.timestamp ?: r.startedAt)
        }
        return out
    }

    private fun readExperiments(base: File, ideaId: String, runsByExperiment: Map<String, List<Triple<String, String, String?>>>): List<ExperimentFact> =
        File(base, ".acadus/experiments").listFiles { f -> f.name.endsWith(".yaml") }.orEmpty().sortedBy { it.name }.mapNotNull { file ->
            val text = runCatching { file.readText() }.getOrNull() ?: return@mapNotNull null
            if (ideaId !in text) return@mapNotNull null
            val doc = runCatching { Yaml().load<Any?>(text) as? Map<*, *> }.getOrNull() ?: return@mapNotNull null
            val tests = testsOf(doc["tests"])
            if (tests.none { it.idea == ideaId }) return@mapNotNull null
            val id = file.nameWithoutExtension
            val state = runCatching { json.parseToJsonElement(File(file.parentFile, "$id.state.json").readText()).jsonObject }.getOrNull()
            val started = ((state?.get("invocation") as? JsonObject)?.get("started_at") as? JsonPrimitive)?.contentOrNull
            val planned = (state?.get("items") as? JsonArray)?.size
            val runs = runsByExperiment[id].orEmpty()
            val firstRun = runs.mapNotNull { parseInstant(it.third) }.minOrNull()
            val at = parseInstant(started) ?: firstRun ?: Instant.ofEpochMilli(file.lastModified())
            ExperimentFact(
                id = id, path = ".acadus/experiments/${file.name}", tests = tests, at = at,
                atText = if (parseInstant(started) != null) started!! else at.toString(),
                producer = doc["producer"]?.toString(), planned = planned,
                finished = runs.count { it.second == "finished" }, runs = runs.size
            )
        }

    /** `tests:` is one `{idea, version, kb?}` mapping or a list of them. */
    private fun testsOf(raw: Any?): List<ExpTest> {
        val items = when (raw) { is Map<*, *> -> listOf(raw); is List<*> -> raw; else -> emptyList() }
        return items.mapNotNull { item ->
            val m = item as? Map<*, *> ?: return@mapNotNull null
            val idea = m["idea"]?.toString() ?: return@mapNotNull null
            val version = (m["version"] as? Number)?.toInt() ?: m["version"]?.toString()?.toIntOrNull() ?: return@mapNotNull null
            ExpTest(idea, version, m["kb"]?.toString())
        }
    }

    private fun readRuns(base: File, ideaId: String): List<RunFact> =
        File(base, ".acadus/runs").listFiles { f -> f.name.endsWith(".json") }.orEmpty().sortedBy { it.name }.mapNotNull { f ->
            val text = runCatching { f.readText() }.getOrNull() ?: return@mapNotNull null
            if (ideaId !in text) return@mapNotNull null
            val r = runCatching { RunRecords.parse(text, f.nameWithoutExtension) }.getOrNull() ?: return@mapNotNull null
            if (r.tests.none { it.idea == ideaId }) return@mapNotNull null
            val at = r.timestamp ?: r.startedAt
            RunFact(
                runId = r.runId ?: f.nameWithoutExtension, producerId = r.producerId, at = parseInstant(at), atText = at.orEmpty(),
                state = r.state, exitCode = r.exitCode, experimentId = r.experimentId, tests = r.tests, commit = r.producedAtCommit,
                params = r.params?.entries?.joinToString(",") { "${it.key}=${(it.value as? JsonPrimitive)?.contentOrNull ?: it.value}" },
                seed = r.seed
            )
        }
}
