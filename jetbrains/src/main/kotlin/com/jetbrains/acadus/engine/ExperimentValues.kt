package com.jetbrains.acadus.engine

import com.jetbrains.acadus.adapters.GitHead
import com.jetbrains.acadus.adapters.exp.ConfigurationSummary
import com.jetbrains.acadus.adapters.exp.string
import com.jetbrains.acadus.model.ArtifactDecl
import com.jetbrains.acadus.model.RunRecord
import com.jetbrains.acadus.model.RunRecords
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/** Where acadus-exp keeps an experiment's files, relative to the project (`docs/experiments.md` of acadus-exp), and the plugin's pinned runs. */
object ExperimentPaths {
    fun experimentFile(id: String) = ".acadus/experiments/$id.yaml"
    fun stateFile(id: String) = ".acadus/experiments/$id.state.json"
    fun aggregateFile(id: String) = ".acadus/experiments/$id/aggregate.json"

    /** The file of a pinned run: the plugin writes it when a single run's value is promoted. */
    fun pinnedRunFile(id: String, runId: String) = ".acadus/experiments/$id/runs/$runId.json"

    /** The manifest producer that owns the values promoted from experiment [id]; producer ids allow letters, digits, and `_`. */
    fun summaryProducerId(id: String) = id.replace(Regex("[^A-Za-z0-9_]"), "_") + "_summary"

    /** An artifact id (letters, digits, `_`, as `\acadusvalue` accepts) built from [parts]. */
    fun artifactId(vararg parts: String) = parts.joinToString("_") { it.replace(Regex("[^A-Za-z0-9_]"), "_") }

    const val PINNED_FORMAT = "acadus-promoted-run/1"
}

/** What a value artifact reads: one statistic of one configuration of an aggregate, or one metric of one pinned run. */
sealed class ExperimentOrigin {
    abstract val experimentId: String
    abstract val metric: String

    data class AggregateStat(override val experimentId: String, val configId: String, override val metric: String, val stat: String) : ExperimentOrigin()
    data class PinnedRun(override val experimentId: String, val runId: String, override val metric: String) : ExperimentOrigin()

    companion object {
        private val AGGREGATE_PATH = Regex("^\\.acadus/experiments/([A-Za-z0-9_-]+)/aggregate\\.json$")
        private val PINNED_PATH = Regex("^\\.acadus/experiments/([A-Za-z0-9_-]+)/runs/([^/]+)\\.json$")
        private val BY_ID = Regex("^\\.by_id\\.([A-Za-z0-9_]+)\\.([^.\\[\\]]+)\\.(mean|std|min|max|n)$")
        private val BY_INDEX = Regex("^\\.configurations\\[(\\d+)]\\.metrics\\.([^.\\[\\]]+)\\.(mean|std|min|max|n)$")
        private val PINNED_SELECTOR = Regex("^\\.values\\.([^.\\[\\]]+)$")

        /** The origin of [artifact], or null when it does not read an experiment file. [root] resolves a configuration given by position. */
        fun of(artifact: ArtifactDecl, root: File): ExperimentOrigin? {
            val path = artifact.path.replace('\\', '/')
            val selector = artifact.selector?.trim()?.removePrefix("json:")?.removePrefix("$") ?: return null
            AGGREGATE_PATH.matchEntire(path)?.let { m ->
                val exp = m.groupValues[1]
                BY_ID.matchEntire(selector)?.let { return AggregateStat(exp, it.groupValues[1], it.groupValues[2], it.groupValues[3]) }
                BY_INDEX.matchEntire(selector)?.let { s ->
                    val config = AggregateFile.read(root, exp)?.configurations?.getOrNull(s.groupValues[1].toInt()) ?: return null
                    return AggregateStat(exp, config.id, s.groupValues[2], s.groupValues[3])
                }
                return null
            }
            PINNED_PATH.matchEntire(path)?.let { m ->
                val metric = PINNED_SELECTOR.matchEntire(selector)?.groupValues?.get(1) ?: return null
                return PinnedRun(m.groupValues[1], m.groupValues[2], metric)
            }
            return null
        }
    }
}

/** `.acadus/experiments/<id>/aggregate.json` (`acadus-aggregate/1`). */
class AggregateFile(val experimentId: String, val producer: String?, val commit: String?, val configurations: List<ConfigurationSummary>) {

    fun configuration(id: String): ConfigurationSummary? = configurations.firstOrNull { it.id == id }

    companion object {
        fun read(root: File, experimentId: String): AggregateFile? {
            val file = File(root, ExperimentPaths.aggregateFile(experimentId))
            val json = runCatching { Json.parseToJsonElement(file.readText()).jsonObject }.getOrNull() ?: return null
            return AggregateFile(
                experimentId = json.string("experiment_id") ?: experimentId,
                producer = json.string("producer"),
                commit = json.string("commit"),
                configurations = (json["configurations"] as? JsonArray).orEmpty().mapIndexedNotNull { i, e -> (e as? JsonObject)?.let { ConfigurationSummary.of(it, i) } }
            )
        }
    }
}

/** An item of an experiment's state file: the run that counts for a planned run, with the values the driver read from it. */
data class StateItem(val index: Int, val configId: String?, val configuration: String?, val params: JsonObject?, val seed: Long?, val runId: String?, val values: Map<String, Double>)

/** `.acadus/experiments/<id>.state.json` (`acadus-experiment-state/1`), which holds each run's value artifacts. */
object ExperimentState {
    fun items(root: File, experimentId: String): List<StateItem> {
        val file = File(root, ExperimentPaths.stateFile(experimentId))
        val json = runCatching { Json.parseToJsonElement(file.readText()).jsonObject }.getOrNull() ?: return emptyList()
        return (json["items"] as? JsonArray).orEmpty().mapNotNull { e ->
            val o = e as? JsonObject ?: return@mapNotNull null
            StateItem(
                index = (o["index"] as? JsonPrimitive)?.contentOrNull?.toIntOrNull() ?: 0,
                configId = o.string("config_id"), configuration = o.string("configuration"),
                params = o["params"] as? JsonObject,
                seed = (o["seed"] as? JsonPrimitive)?.contentOrNull?.toLongOrNull(),
                runId = o.string("run_id"),
                values = ((o["values"] as? JsonObject) ?: JsonObject(emptyMap())).mapNotNull { (k, v) -> (v as? JsonPrimitive)?.doubleOrNull?.let { k to it } }.toMap()
            )
        }
    }
}

/** A newer finished result than the one a value is bound to; see [ExperimentSupersession]. */
data class Superseded(
    val experimentId: String,
    val configuration: String,
    /** Finished runs of the configuration that the bound result does not cite, newest last. */
    val newerRuns: List<RunRecord>
) {
    val latest: RunRecord get() = newerRuns.last()

    fun message(): String {
        val n = newerRuns.size
        val at = latest.endedAt ?: latest.timestamp
        return "This value comes from experiment '$experimentId', configuration $configuration, but $n newer finished run${if (n == 1) "" else "s"} " +
            "of that configuration exist${if (n == 1) "s" else ""} (the latest ended ${at ?: "at an unknown time"})."
    }
}

/**
 * Whether the result a bound value comes from has been superseded. The rule, in full:
 *
 * A finished run of the same experiment and configuration (same parameters; for a pinned run
 * also the same seed) is newer than the bound result when
 * 1. it is not one of the runs the bound result cites (the aggregate's `run_ids` of the
 *    configuration, or the pinned run itself),
 * 2. it ended after the latest run the bound result cites (`ended_at`, else the record's
 *    `timestamp`), and
 * 3. it was made at the commit of the bound result or at a commit that descends from it
 *    (`git merge-base --is-ancestor`); outside git, or when the bound result has no commit, only
 *    1 and 2 apply. A run at a commit that is not a descendant (another branch) is ignored.
 *
 * An aggregate that was written again is not "newer" by this rule: the value then differs from
 * the text, which is what the stale check reports.
 */
object ExperimentSupersession {

    private class Cached(val stamp: String, val records: List<RunRecord>)
    private val cache = ConcurrentHashMap<String, Cached>()

    /** The finished runs of [experimentId] in `.acadus/runs/` (aggregate records excluded), cached until the folder changes. */
    fun finishedRuns(root: File, experimentId: String): List<RunRecord> {
        val dir = File(root, ".acadus/runs")
        val files = dir.listFiles { f -> f.name.endsWith(".json") } ?: return emptyList()
        val stamp = "${files.size}:${files.maxOfOrNull { it.lastModified() } ?: 0}:${dir.lastModified()}"
        val key = "${root.canonicalPath}:$experimentId"
        cache[key]?.takeIf { it.stamp == stamp }?.let { return it.records }
        val records = files.mapNotNull { f ->
            runCatching { RunRecords.parse(f.readText(), f.nameWithoutExtension) }.getOrNull()
                ?.let { it.takeIf { r -> r.experimentId == experimentId && r.isFinished && !r.extra.containsKey("aggregate_of") } }
                ?.let { r -> if (r.runId == null) r.copy(runId = f.nameWithoutExtension) else r }
        }
        cache[key] = Cached(stamp, records)
        return records
    }

    fun check(root: File, origin: ExperimentOrigin): Superseded? = when (origin) {
        is ExperimentOrigin.AggregateStat -> checkAggregate(root, origin)
        is ExperimentOrigin.PinnedRun -> checkPinned(root, origin)
    }

    private fun checkAggregate(root: File, origin: ExperimentOrigin.AggregateStat): Superseded? {
        val aggregate = AggregateFile.read(root, origin.experimentId) ?: return null
        val config = aggregate.configuration(origin.configId) ?: return null
        val all = finishedRuns(root, origin.experimentId)
        val cited = config.runIds.toSet()
        val boundEnd = all.filter { it.runId in cited }.mapNotNull { endOf(it) }.maxOrNull() ?: return null
        val newer = all.filter { it.runId !in cited && sameParams(it.params, config.params) && (endOf(it) ?: "") > boundEnd && descends(root, aggregate.commit, it.producedAtCommit) }
            .sortedBy { endOf(it) }
        return if (newer.isEmpty()) null else Superseded(origin.experimentId, config.key.ifBlank { config.id }, newer)
    }

    private fun checkPinned(root: File, origin: ExperimentOrigin.PinnedRun): Superseded? {
        val all = finishedRuns(root, origin.experimentId)
        val bound = all.firstOrNull { it.runId == origin.runId } ?: return null
        val boundEnd = endOf(bound) ?: return null
        val newer = all.filter { it.runId != bound.runId && it.seed == bound.seed && sameParams(it.params, bound.params) && (endOf(it) ?: "") > boundEnd && descends(root, bound.producedAtCommit, it.producedAtCommit) }
            .sortedBy { endOf(it) }
        return if (newer.isEmpty()) null else Superseded(origin.experimentId, ExperimentValuesFormat.params(bound.params) + (bound.seed?.let { ", seed $it" } ?: ""), newer)
    }

    private fun endOf(r: RunRecord): String? = r.endedAt ?: r.timestamp

    private fun descends(root: File, bound: String?, candidate: String?): Boolean = when {
        bound == null -> true
        candidate == null -> false
        else -> GitHead.isAncestor(root, bound, candidate)
    }

    /** Parameter objects are equal when every key has the same value, numbers compared as numbers (`2` and `2.0`). */
    fun sameParams(a: JsonObject?, b: JsonObject?): Boolean {
        if (a == null || b == null) return a == b
        if (a.keys != b.keys) return false
        return a.all { (k, v) ->
            val w = b[k]
            val x = (v as? JsonPrimitive)?.doubleOrNull
            val y = (w as? JsonPrimitive)?.doubleOrNull
            if (x != null && y != null) x == y else v == w
        }
    }
}

internal object ExperimentValuesFormat {
    fun params(p: JsonObject?): String = p?.entries?.joinToString(",") { (k, v) -> "$k=${(v as? JsonPrimitive)?.contentOrNull ?: v}" }.orEmpty()
}
