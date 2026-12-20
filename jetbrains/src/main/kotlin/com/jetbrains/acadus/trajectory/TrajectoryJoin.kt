package com.jetbrains.acadus.trajectory

import com.jetbrains.acadus.implementation.ImplementationRecord
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull

/**
 * Joins what acadus-kb returns for an idea (`ideation trajectory`) with what the project holds, by idea id and
 * version, into one list of [TrajectoryEvent]s sorted by instant.
 *
 * Rules:
 * - Every KB event becomes one event of its own kind, except `code`, which is merged with the project's
 *   implementation record of the same id (see below).
 * - Every plan of the project that names the idea is a `plan` event at its `created_at`; every implementation
 *   record that names it is a `code` event at its `created_at`; every experiment file whose `tests` names it is an
 *   `experiment` event (at the start of its last invocation, else its first run, else the file's time); every run
 *   record whose `tests` names it is a `run` event at the record's `timestamp`.
 * - One event per thing: a KB `code` event and the project's record with the same implementation id are one event
 *   (dated by the project's `created_at`, which is the real time of the work, since acadus-kb can only date it at
 *   its earliest run), enriched with the KB's commit ranges, results, and run count. An experiment that a KB result
 *   names, and a run that a KB result cites (`acadus:<project>/<producer>/<run id>`), keep their project event and
 *   gain the KB side and the result's id. A run seen only in a KB result is part of that result's event.
 * - Sorting: by instant, then by [EventKind] order, then by id. An event whose time does not parse sorts last.
 *   acadus-kb dates a result to the second, and the experiment's aggregate record is made just before it, within that
 *   second, so a result sorts at the latest of its own time, the runs it cites, and the project's runs of the experiment
 *   it records. Its displayed time stays the one acadus-kb gave.
 */
object TrajectoryJoin {

    private const val NO_KB = "No knowledge base is connected for this project, so only what the project holds is shown."

    fun join(ideaId: String, kb: JsonObject?, kbNote: String?, project: ProjectSide): Trajectory {
        val notes = mutableListOf<String>()
        val idea = kb?.get("idea") as? JsonObject
        val kbEvents = (kb?.get("events") as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }
        if (kb == null) notes += kbNote ?: NO_KB
        (kb?.get("note") as? JsonPrimitive)?.contentOrNull?.let { notes += it }
        if (project.isEmpty) notes += "The project holds no plan, implementation, experiment, or run for this idea."

        val results = kbEvents.filter { it.str("kind") == "result" }
        val citedRuns = mutableMapOf<String, MutableList<String>>()
        val experimentsInResults = mutableMapOf<String, MutableList<String>>()
        results.forEach { r ->
            val rid = r.str("result").orEmpty()
            (r["runs"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonObject)?.str("ref") }.forEach { ref ->
                citedRuns.getOrPut(ref.substringAfterLast('/')) { mutableListOf() } += rid
            }
            (r["experiment"] as? JsonObject)?.str("id")?.let { experimentsInResults.getOrPut(it) { mutableListOf() } += rid }
        }

        val events = mutableListOf<TrajectoryEvent>()
        val projectExperiments = project.experiments.map { it.id }.toSet()
        val latestRun = project.runs.filter { it.at != null }.groupBy { it.experimentId }.mapValues { (_, runs) -> runs.maxOf { it.at!! } }
        val runInstant = project.runs.mapNotNull { r -> r.at?.let { r.runId to it } }.toMap()
        val codeByImpl = kbEvents.filter { it.str("kind") == "code" }.groupBy { it.str("implementation").orEmpty() }

        kbEvents.forEach { e ->
            when (e.str("kind")) {
                "version" -> events += kbEvent(e, EventKind.VERSION, "Version ${e.int("version")} (${e.str("type").orEmpty()})",
                    e.str("statement").orEmpty() + e.str("by")?.let { " (by $it)" }.orEmpty(), e.int("version"), e.str("version"),
                    listOf(NavTarget.KbRoute("x/ideation/idea/$ideaId", "Idea in the knowledge base")))
                "grounding" -> events += grounding(e)
                "session" -> events += session(e)
                "related-idea" -> events += related(e)
                "result" -> events += result(e, projectExperiments).let { ev ->
                    val experiment = (e["experiment"] as? JsonObject)?.str("id")
                    val cited = (e["runs"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonObject)?.str("ref")?.substringAfterLast('/') }.mapNotNull { runInstant[it] }
                    val bound = (cited + listOfNotNull(experiment?.let { latestRun[it] })).maxOrNull()
                    if (bound != null && ev.at != null && bound > ev.at) ev.copy(sortAt = bound) else ev
                }
                "status" -> events += kbEvent(e, EventKind.STATUS, "Status proposal ${e.str("outcome").orEmpty()}: ${e.str("status").orEmpty()}",
                    listOfNotNull(e.str("previous")?.let { "was $it" }, e.str("note"), e.str("rationale")).joinToString("; "), null, e.str("proposal"), emptyList())
                "code" -> {} // merged below, by implementation id
            }
        }

        project.plans.forEach { p ->
            events += TrajectoryEvent(
                parseInstant(p.createdAt), p.createdAt, EventKind.PLAN, "Plan ${p.id}: ${p.title}",
                "${p.status.wire}" + p.approvedBy?.let { ", approved by $it" }.orEmpty(), p.idea.version, setOf(Side.PROJECT), p.id,
                listOf(NavTarget.ProjectFile(".acadus/plans/${p.id}.md", "Plan file"))
            )
        }

        val recordIds = project.implementations.map { it.id }.toSet()
        project.implementations.forEach { r -> events += implementation(r, codeByImpl[r.id].orEmpty()) }
        codeByImpl.filterKeys { it !in recordIds }.forEach { (_, list) -> events += kbOnlyCode(list) }

        project.experiments.forEach { x ->
            val inResults = experimentsInResults[x.id].orEmpty()
            val counts = (if (x.planned != null) "${x.finished} of ${x.planned} runs finished" else "${x.finished} runs finished")
            events += TrajectoryEvent(
                x.at, x.atText, EventKind.EXPERIMENT, "Experiment ${x.id}",
                listOfNotNull("tests ${x.tests.joinToString(", ")}", x.producer?.let { "producer $it" }, counts,
                    inResults.takeIf { it.isNotEmpty() }?.let { "recorded in ${it.joinToString(", ")}" }).joinToString("; "),
                x.tests.firstOrNull { it.idea == ideaId }?.version, if (inResults.isEmpty()) setOf(Side.PROJECT) else setOf(Side.PROJECT, Side.KB), x.id,
                listOf(NavTarget.Experiment(x.id), NavTarget.ProjectFile(x.path, "Experiment file"))
            )
        }

        project.runs.forEach { r ->
            val cited = citedRuns[r.runId].orEmpty()
            events += TrajectoryEvent(
                r.at, r.atText, EventKind.RUN, (if (r.isAggregate) "Aggregate " else "Run ") + r.runId,
                listOfNotNull(r.state + (r.exitCode?.takeIf { it != 0 }?.let { " (exit $it)" } ?: ""), r.experimentId?.let { "experiment $it" },
                    r.params, r.seed?.let { "seed $it" }, cited.takeIf { it.isNotEmpty() }?.let { "cited by ${it.joinToString(", ")}" }).joinToString("; "),
                r.tests.firstOrNull { it.idea == ideaId }?.version, if (cited.isEmpty()) setOf(Side.PROJECT) else setOf(Side.PROJECT, Side.KB), r.runId,
                listOf(NavTarget.RunLogs(r.runId))
            )
        }

        val sorted = events.sortedWith(
            compareBy<TrajectoryEvent, java.time.Instant?>(nullsLast(naturalOrder())) { it.sortAt }
                .thenBy { it.kind.ordinal }.thenBy { it.id.orEmpty() }.thenBy { it.title }
        )
        return Trajectory(
            ideaId = ideaId, title = idea?.str("title"), status = idea?.str("status"), currentVersion = idea?.int("version"),
            events = sorted, notes = notes
        )
    }

    // --- KB events ---

    private fun kbEvent(e: JsonObject, kind: EventKind, title: String, detail: String, version: Int?, id: String?, targets: List<NavTarget>) =
        TrajectoryEvent(parseInstant(e.str("at")), e.str("at").orEmpty(), kind, title, detail, version, setOf(Side.KB), id, targets)

    private val PAPER_ID = Regex("^[a-z]+[0-9]{4}[a-z0-9]*-[a-z0-9]{6}$")

    /** The page of the knowledge base tab that shows a grounding target: a claim opens its paper, a paper itself, else a concept. */
    internal fun groundingRoute(target: String): String = when {
        '#' in target -> "paper/${target.substringBefore('#')}"
        PAPER_ID.matches(target) -> "paper/$target"
        else -> "concept/$target"
    }

    private fun grounding(e: JsonObject): TrajectoryEvent {
        val target = e.str("target").orEmpty()
        val local = (e.str("layer") ?: "local") == "local"
        return kbEvent(e, EventKind.GROUNDING, "${e.str("relation").orEmpty()} $target",
            "\"${e.str("evidence").orEmpty()}\"" + e.str("by")?.let { " (accepted by $it)" }.orEmpty(), null, target,
            if (local && target.isNotEmpty()) listOf(NavTarget.KbRoute(groundingRoute(target), if ('#' in target) "Paper of the claim" else "Open in the knowledge base")) else emptyList())
    }

    private fun session(e: JsonObject): TrajectoryEvent {
        val id = e.str("session").orEmpty()
        val turns = (e["turns"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonObject)?.int("n") }
        val missing = e.bool("missing")
        return kbEvent(e, EventKind.SESSION, "Session ${e.str("title") ?: id}",
            if (missing) "the session record is gone" else "cites turn${if (turns.size == 1) "" else "s"} ${turns.joinToString(", ")}", null, id,
            if (missing) emptyList() else listOf(NavTarget.KbRoute("x/ideation/session/$id" + turns.firstOrNull()?.let { "?turn=$it" }.orEmpty(), "Session in the knowledge base")))
    }

    private fun related(e: JsonObject): TrajectoryEvent {
        val other = e.str("idea").orEmpty()
        val ancestor = e.str("direction") == "ancestor"
        val relations = (e["relations"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull }.joinToString(", ")
        val local = (e.str("layer") ?: "local") == "local" && !e.bool("missing")
        return kbEvent(e, EventKind.RELATED_IDEA, (if (ancestor) "Derives from " else "Led to ") + (e.str("title") ?: other),
            listOfNotNull(relations.takeIf { it.isNotEmpty() }, e.str("status")?.let { "status $it" }, if (e.bool("missing")) "the idea is gone" else null).joinToString("; "),
            e.int("version"), other, if (local) listOf(NavTarget.KbRoute("x/ideation/idea/$other", "Idea in the knowledge base")) else emptyList())
    }

    private fun result(e: JsonObject, projectExperiments: Set<String>): TrajectoryEvent {
        val id = e.str("result").orEmpty()
        val runs = (e["runs"] as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }
        val failed = runs.count { it.bool("failed") }
        val dirty = runs.count { it.bool("dirty") }
        val experiment = e["experiment"] as? JsonObject
        val experimentId = experiment?.str("id")
        val detail = listOfNotNull(
            e.str("statement"),
            "${runs.size} run${if (runs.size == 1) "" else "s"}" + listOfNotNull(failed.takeIf { it > 0 }?.let { "$it failed" }, dirty.takeIf { it > 0 }?.let { "$it dirty" })
                .takeIf { it.isNotEmpty() }?.joinToString(", ", " (", ")").orEmpty(),
            experiment?.let { "experiment $experimentId, ${it.int("configurations") ?: 0} configurations" },
            if (e.bool("orphaned")) "orphaned" else null
        ).joinToString("; ")
        val targets = mutableListOf<NavTarget>(NavTarget.KbRoute("x/ideation/result/$id", "Result in the knowledge base"))
        if (experimentId != null && experimentId in projectExperiments) targets += NavTarget.Experiment(experimentId)
        return kbEvent(e, EventKind.RESULT, "Result $id: ${e.str("outcome").orEmpty()}", detail, e.int("version"), id, targets)
    }

    // --- code ---

    private fun short(c: String?) = c?.take(7).orEmpty()

    private fun implementation(r: ImplementationRecord, kbEvents: List<JsonObject>): TrajectoryEvent {
        val ranges = kbEvents.map { it.str("base_commit") to it.str("head_commit") }.distinct()
        val results = kbEvents.flatMap { (it["results"] as? JsonArray).orEmpty().mapNotNull { x -> (x as? JsonPrimitive)?.contentOrNull } }.distinct()
        val runCount = kbEvents.sumOf { it.int("run_count") ?: 0 }
        val checks = r.checks.joinToString(", ") { "${it.check} ${it.status}" }
        val detail = listOfNotNull(
            r.state, "branch ${r.branch}",
            if (r.headCommit != null) "${short(r.baseCommit)}..${short(r.headCommit)}" else "from ${short(r.baseCommit)}",
            "plan ${r.plan}", checks.takeIf { it.isNotEmpty() },
            if (kbEvents.isNotEmpty()) "behind $runCount run${if (runCount == 1) "" else "s"} in ${results.joinToString(", ")}" else null,
            ranges.filter { it.first != r.baseCommit || it.second != r.headCommit }.takeIf { it.isNotEmpty() }
                ?.joinToString(", ", "the knowledge base also saw ") { "${short(it.first)}..${short(it.second)}" }
        ).joinToString("; ")
        val targets = mutableListOf<NavTarget>(NavTarget.ProjectFile(".acadus/implementations/${r.id}.json", "Implementation record"))
        if (r.headCommit != null) targets += NavTarget.CommitDiff(r.baseCommit, r.headCommit)
        targets += NavTarget.ProjectFile(".acadus/plans/${r.plan}.md", "Plan file")
        return TrajectoryEvent(
            parseInstant(r.createdAt), r.createdAt, EventKind.CODE, "Implementation ${r.id}", detail, r.idea.version,
            if (kbEvents.isEmpty()) setOf(Side.PROJECT) else setOf(Side.PROJECT, Side.KB), r.id, targets
        )
    }

    private fun kbOnlyCode(events: List<JsonObject>): TrajectoryEvent {
        val first = events.minByOrNull { parseInstant(it.str("at")) ?: java.time.Instant.MAX }!!
        val id = first.str("implementation").orEmpty()
        val results = events.flatMap { (it["results"] as? JsonArray).orEmpty().mapNotNull { x -> (x as? JsonPrimitive)?.contentOrNull } }.distinct()
        val ranges = events.map { "${short(it.str("base_commit"))}..${short(it.str("head_commit"))}" }.distinct()
        val version = Regex("@([0-9]+)$").find(first.str("idea_ref").orEmpty())?.groupValues?.get(1)?.toIntOrNull()
        val targets = events.mapNotNull { e ->
            val b = e.str("base_commit"); val h = e.str("head_commit")
            if (b != null && h != null) NavTarget.CommitDiff(b, h) else null
        }
        return kbEvent(first, EventKind.CODE, "Implementation $id",
            "plan ${first.str("plan").orEmpty()}; ${ranges.joinToString(", ")}; behind ${events.sumOf { it.int("run_count") ?: 0 }} runs in ${results.joinToString(", ")}; the project has no record of it",
            version, id, targets)
    }

    private fun JsonObject.str(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString || it.contentOrNull != "null" }?.contentOrNull
    private fun JsonObject.int(key: String): Int? = (this[key] as? JsonPrimitive)?.intOrNull
    private fun JsonObject.bool(key: String): Boolean = (this[key] as? JsonPrimitive)?.booleanOrNull == true
}
