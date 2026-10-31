package com.jetbrains.acadus.trajectory

import java.time.Instant
import java.time.OffsetDateTime

/**
 * The kinds of event on an idea's trajectory. The declaration order is the order of events with the same
 * instant: what the idea grew from first (version, grounding, session, related idea), then what was built
 * and run for it (plan, code, experiment, run), then what it showed (result, status).
 */
enum class EventKind(val wire: String, val label: String) {
    VERSION("version", "Version"),
    GROUNDING("grounding", "Literature"),
    SESSION("session", "Session"),
    RELATED_IDEA("related-idea", "Related idea"),
    PLAN("plan", "Plan"),
    CODE("code", "Code"),
    EXPERIMENT("experiment", "Experiment"),
    RUN("run", "Run"),
    RESULT("result", "Result"),
    STATUS("status", "Status");

    companion object {
        fun ofWire(text: String?): EventKind? = entries.firstOrNull { it.wire == text }
    }
}

/** Where an event was seen. An event seen on both sides (an implementation, an experiment, a run) is one event with both. */
enum class Side { KB, PROJECT }

/** Where a click on an event can go. The UI decides how each opens; the join only names them. */
sealed interface NavTarget {
    val label: String

    /** A page of the knowledge base tab: `paper/<id>`, `x/ideation/result/<id>`, and so on. */
    data class KbRoute(val route: String, override val label: String) : NavTarget

    /** A file of the project, as a path relative to its root. */
    data class ProjectFile(val path: String, override val label: String) : NavTarget

    /** An experiment, shown in the Experiments tab. */
    data class Experiment(val id: String) : NavTarget {
        override val label: String get() = "Experiments tab: $id"
    }

    /** The logs of a run, as the Runs tab opens them. */
    data class RunLogs(val runId: String) : NavTarget {
        override val label: String get() = "Logs of $runId"
    }

    /** The diff of a commit range of the project's repository. */
    data class CommitDiff(val base: String, val head: String) : NavTarget {
        override val label: String get() = "Diff ${base.take(7)}..${head.take(7)}"
    }
}

/** One row of the timeline. [at] is null when the source gave no time that parses; such rows sort last. */
data class TrajectoryEvent(
    val at: Instant?,
    val atText: String,
    val kind: EventKind,
    val title: String,
    val detail: String,
    /** The idea version the event is about, when it names one. */
    val version: Int?,
    val sides: Set<Side>,
    /** The id of what the event is about (implementation, experiment, run, result, plan, idea), when it has one. */
    val id: String?,
    val targets: List<NavTarget>,
    /** The instant the event sorts by: [at], except for a result, which sorts after the runs it records (see [TrajectoryJoin]). */
    val sortAt: Instant? = at
) {
    val inKb: Boolean get() = Side.KB in sides
    val inProject: Boolean get() = Side.PROJECT in sides
}

/** The joined trajectory of one idea. [notes] say what is missing and why. */
data class Trajectory(
    val ideaId: String,
    val title: String?,
    val status: String?,
    val currentVersion: Int?,
    val events: List<TrajectoryEvent>,
    val notes: List<String>
) {
    fun filtered(kinds: Set<EventKind>? = null, version: Int? = null): List<TrajectoryEvent> =
        events.filter { (kinds == null || it.kind in kinds) && (version == null || it.version == null || it.version == version) }

    /** One line per event, for a person reading a terminal and for an agent. */
    fun lines(events: List<TrajectoryEvent> = this.events): List<String> = events.map {
        val v = it.version?.let { v -> " v$v" }.orEmpty()
        val where = it.sides.sortedBy { s -> s.ordinal }.joinToString("+") { s -> s.name.lowercase() }
        "${it.atText} ${it.kind.wire}$v [$where] ${it.title}" + if (it.detail.isNotBlank()) ": ${it.detail}" else ""
    }
}

internal fun parseInstant(text: String?): Instant? {
    if (text.isNullOrBlank()) return null
    return runCatching { Instant.parse(text) }.getOrNull()
        ?: runCatching { OffsetDateTime.parse(text).toInstant() }.getOrNull()
}
