package io.acadus.adapters.exp

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import java.math.BigDecimal
import java.math.MathContext

/**
 * The shapes of acadus-exp's `experiment` commands (`docs/agents/exp/cli.md#experiment` and
 * `docs/agents/exp/experiments.md` of acadus-exp), read with the same leniency as [ExpRunSummary]: a field
 * that is absent is null, and an unknown field is ignored.
 */
data class ExpCounts(
    val planned: Int = 0,
    val pending: Int = 0,
    val queued: Int = 0,
    val running: Int = 0,
    val finished: Int = 0,
    val failed: Int = 0,
    val cancelled: Int = 0,
    val lost: Int = 0
) {
    /** Runs that ended in a way that is not `finished`. */
    val problems: Int get() = failed + cancelled + lost

    /** Runs in progress: queued, or running. */
    val active: Int get() = queued + running

    /** Runs that are over, whatever way they ended. */
    val ended: Int get() = finished + problems

    companion object {
        fun of(json: JsonObject?): ExpCounts = if (json == null) ExpCounts() else ExpCounts(
            json.int("planned") ?: 0, json.int("pending") ?: 0, json.int("queued") ?: 0, json.int("running") ?: 0,
            json.int("finished") ?: 0, json.int("failed") ?: 0, json.int("cancelled") ?: 0, json.int("lost") ?: 0
        )
    }
}

/** An idea version an experiment tests, as `idea@version`. */
data class ExpTest(val idea: String, val version: Int, val kb: String?) {
    override fun toString() = "$idea@$version"

    companion object {
        fun listOf(element: JsonElement?): List<ExpTest> = (element as? JsonArray).orEmpty().mapNotNull { e ->
            val o = e as? JsonObject ?: return@mapNotNull null
            ExpTest(o.string("idea") ?: return@mapNotNull null, o.int("version") ?: return@mapNotNull null, o.string("kb"))
        }
    }
}

/** One entry of `experiment list`: one file in `.acadus/experiments/`, valid or not. */
data class ExperimentEntry(
    val id: String,
    val path: String?,
    val valid: Boolean,
    val problems: List<String>,
    val producer: String?,
    val target: String?,
    val description: String?,
    val tests: List<ExpTest>,
    val planned: Int?,
    /** `not-started`, `running`, `complete`, or `incomplete`; null for a file that could not be read. */
    val state: String?,
    val counts: ExpCounts?,
    val stopped: String?
) {
    /** The idea version the experiment tests, or an empty text. */
    val ideaText: String get() = tests.joinToString(", ")

    companion object {
        fun of(json: JsonObject): ExperimentEntry? {
            val id = json.string("id") ?: return null
            return ExperimentEntry(
                id = id,
                path = json.string("path"),
                valid = json.bool("valid") ?: true,
                problems = problemTexts(json["problems"]),
                producer = json.string("producer"),
                target = json.string("target"),
                description = json.string("description"),
                tests = ExpTest.listOf(json["tests"]),
                planned = json.int("planned"),
                state = json.string("state"),
                counts = (json["counts"] as? JsonObject)?.let { ExpCounts.of(it) },
                stopped = json.string("stopped")
            )
        }

        /** Problems come as `{severity, message, ...}` objects; a plain string is accepted too. */
        internal fun problemTexts(element: JsonElement?): List<String> = (element as? JsonArray).orEmpty().mapNotNull {
            (it as? JsonObject)?.string("message") ?: (it as? JsonPrimitive)?.contentOrNull
        }
    }
}

/** One planned run of an experiment, as `experiment status` lists it. */
data class ExperimentRun(
    val index: Int,
    val configuration: String,
    val params: JsonObject?,
    val seed: Long?,
    val runId: String?,
    /** `pending` (nothing started for it yet), `queued`, `running`, `finished`, `failed`, `cancelled`, or `lost`. */
    val state: String,
    val reused: Boolean,
    val error: String?,
    val jobId: String?,
    val schedulerState: String?,
    val schedulerDetail: String?
) {
    /** `PENDING (Priority)` for a queued Slurm task, `RUNNING`, or the final scheduler state; null off a scheduler. */
    val schedulerText: String? get() = when {
        schedulerState == null -> null
        schedulerDetail.isNullOrBlank() -> schedulerState
        else -> "$schedulerState ($schedulerDetail)"
    }

    companion object {
        fun of(json: JsonObject): ExperimentRun = ExperimentRun(
            index = json.int("index") ?: 0,
            configuration = json.string("configuration").orEmpty(),
            params = json["params"] as? JsonObject,
            seed = json.long("seed"),
            runId = json.string("run_id"),
            state = json.string("state") ?: "pending",
            reused = json.bool("reused") ?: false,
            error = json.string("error"),
            jobId = json.string("job_id"),
            schedulerState = json.string("scheduler_state"),
            schedulerDetail = json.string("scheduler_detail")
        )
    }
}

/** `experiment status ID`. */
data class ExperimentStatus(
    val experimentId: String,
    val producer: String?,
    val state: String,
    val driverAlive: Boolean,
    val driverPid: Long?,
    val stopped: String?,
    val target: String?,
    val commit: String?,
    val concurrency: Int?,
    val budgetMaxRuns: Int?,
    val budgetMaxHours: Double?,
    val tests: List<ExpTest>,
    val startedAt: String?,
    val endedAt: String?,
    val counts: ExpCounts,
    val runs: List<ExperimentRun>,
    val warnings: List<String>
) {
    /**
     * True while a driver works on it, which is what the IDE keeps following. Runs a dead driver
     * left going are not followed: the next `status` finalizes them, and the tab shows them with
     * [driverLost] so that a person can look or cancel.
     */
    val inProgress: Boolean get() = state == "running" || driverAlive

    /** `driver-lost` and its kin: the driver is gone and the runs it started may not be. */
    val driverLost: Boolean get() = stopped == "driver-lost"

    companion object {
        fun of(json: JsonObject): ExperimentStatus {
            val driver = json["driver"] as? JsonObject
            val budget = json["budget"] as? JsonObject
            return ExperimentStatus(
                experimentId = json.string("experiment_id").orEmpty(),
                producer = json.string("producer"),
                state = json.string("state") ?: "not-started",
                driverAlive = driver?.bool("alive") ?: false,
                driverPid = driver?.long("pid"),
                stopped = json.string("stopped"),
                target = json.string("target"),
                commit = json.string("commit"),
                concurrency = json.int("concurrency"),
                budgetMaxRuns = budget?.int("max_runs"),
                budgetMaxHours = (budget?.get("max_hours") as? JsonPrimitive)?.doubleOrNull,
                tests = ExpTest.listOf(json["tests"]),
                startedAt = json.string("started_at"),
                endedAt = json.string("ended_at"),
                counts = ExpCounts.of(json["counts"] as? JsonObject),
                runs = (json["runs"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonObject)?.let { o -> ExperimentRun.of(o) } },
                warnings = (json["warnings"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
            )
        }
    }
}

/** The statistics of one value artifact over the finished runs of one configuration. [std] is null for fewer than two runs. */
data class MetricStats(
    val n: Int,
    val mean: Double?,
    val std: Double?,
    val min: Double?,
    val max: Double?,
    val runIds: List<String>
) {
    companion object {
        fun of(json: JsonObject): MetricStats = MetricStats(
            n = json.int("n") ?: 0,
            mean = number(json["mean"]),
            std = number(json["std"]),
            min = number(json["min"]),
            max = number(json["max"]),
            runIds = (json["run_ids"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
        )

        internal fun number(element: JsonElement?): Double? = if (element == null || element is JsonNull) null else (element as? JsonPrimitive)?.doubleOrNull
    }
}

/** One configuration of a comparison or an aggregate: a point of the grid with its metrics. */
data class ConfigurationSummary(
    val index: Int,
    val id: String,
    val key: String,
    val params: JsonObject?,
    val runs: ExpCounts,
    val runIds: List<String>,
    val metrics: Map<String, MetricStats>
) {
    companion object {
        fun of(json: JsonObject, fallbackIndex: Int = 0): ConfigurationSummary = ConfigurationSummary(
            index = json.int("index") ?: fallbackIndex,
            id = json.string("id").orEmpty(),
            key = json.string("key").orEmpty(),
            params = json["params"] as? JsonObject,
            runs = ExpCounts.of(json["runs"] as? JsonObject),
            runIds = (json["run_ids"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull },
            metrics = ((json["metrics"] as? JsonObject) ?: JsonObject(emptyMap())).mapNotNull { (k, v) ->
                (v as? JsonObject)?.let { k to MetricStats.of(it) }
            }.toMap()
        )
    }
}

/** `experiment compare ID`. */
data class ExperimentComparison(
    val experimentId: String,
    val producer: String?,
    val commit: String?,
    val metrics: List<String>,
    val configurations: List<ConfigurationSummary>,
    val warnings: List<String>
) {
    /** True when no configuration has a number for any metric: nothing finished that produced one. */
    val hasNoValues: Boolean get() = configurations.none { c -> c.metrics.values.any { it.n > 0 } }

    companion object {
        fun of(json: JsonObject): ExperimentComparison = ExperimentComparison(
            experimentId = json.string("experiment_id").orEmpty(),
            producer = json.string("producer"),
            commit = json.string("commit"),
            metrics = (json["metrics"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull },
            configurations = (json["configurations"] as? JsonArray).orEmpty().mapIndexedNotNull { i, e ->
                (e as? JsonObject)?.let { ConfigurationSummary.of(it, i) }
            },
            warnings = (json["warnings"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
        )
    }
}

/** `experiment run ID --dry-run`: what a start would do. */
data class ExperimentPlan(
    val experimentId: String,
    val target: String?,
    val commit: String?,
    val configurations: Int,
    val runs: Int,
    val toRun: Int,
    val skipped: Int,
    val deferred: Int,
    val warnings: List<String>
) {
    /** `8 runs in 4 configurations: 6 to start, 2 reused, 0 beyond the budget.` */
    fun summary(): String =
        "$runs runs in $configurations configurations: $toRun to start, $skipped already finished at this commit, $deferred beyond the budget of one start."

    companion object {
        fun of(json: JsonObject): ExperimentPlan {
            val runs = (json["runs"] as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }
            fun count(action: String) = json.int(action) ?: runs.count { it.string("action") == if (action == "to_run") "run" else action }
            return ExperimentPlan(
                experimentId = json.string("experiment_id").orEmpty(),
                target = json.string("target"),
                commit = json.string("commit"),
                configurations = (json["configurations"] as? JsonArray)?.size ?: json.int("configurations") ?: 0,
                runs = runs.size,
                toRun = count("to_run"),
                skipped = count("skipped"),
                deferred = count("deferred"),
                warnings = (json["warnings"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
            )
        }
    }
}

/** How the Experiments tab and the tools print numbers and states. */
object ExperimentFormat {

    /** A number to four significant digits without trailing zeros: `0.615`, `0.007071`, `12`, `1.2E-7`. Empty for null. */
    fun number(value: Double?): String {
        if (value == null || value.isNaN() || value.isInfinite()) return ""
        if (value == 0.0) return "0"
        val rounded = BigDecimal(value).round(MathContext(4)).stripTrailingZeros()
        return if (rounded.precision() - rounded.scale() < -4 || rounded.precision() - rounded.scale() > 9) rounded.toString() else rounded.toPlainString()
    }

    /** `0.615 ± 0.007071`, or just the mean for one run (the spread is not defined), or empty with no values. */
    fun meanStd(stats: MetricStats?): String = when {
        stats == null || stats.n == 0 || stats.mean == null -> ""
        stats.std == null -> number(stats.mean)
        else -> number(stats.mean) + " ± " + number(stats.std)
    }

    /** `3/8` on a progress bar: runs that ended over runs planned. */
    fun progress(counts: ExpCounts?): String = counts?.let { "${it.ended}/${it.planned}" }.orEmpty()

    /** `2 failed, 1 cancelled` for the run problems of [counts], or empty. */
    fun problemText(counts: ExpCounts?): String {
        if (counts == null) return ""
        return listOfNotNull(
            counts.failed.takeIf { it > 0 }?.let { "$it failed" },
            counts.cancelled.takeIf { it > 0 }?.let { "$it cancelled" },
            counts.lost.takeIf { it > 0 }?.let { "$it lost" }
        ).joinToString(", ")
    }

    /** `depth=2, lr=0.1` for a parameter object, in the order the object has them. */
    fun params(params: JsonObject?): String =
        params?.entries?.joinToString(", ") { (k, v) -> "$k=${(v as? JsonPrimitive)?.contentOrNull ?: v.toString()}" }.orEmpty()
}
