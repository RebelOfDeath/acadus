package io.acadus.adapters.kb

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject

/** A venue `acadus-kb submit-check` has rules for. */
data class SubmissionVenue(val id: String, val name: String, val year: Int, val read: String, val old: Boolean)

/** The venues and the one whose style the manuscript loads, if any. */
data class SubmissionVenues(val venues: List<SubmissionVenue>, val guess: String?)

/**
 * One finding of a submission check. [label] is `wrong` (measured exactly), `looks_wrong` (for a person to judge)
 * or `could_not_verify`. [file] is relative to the report's project folder, [line] and [page] are 1-based.
 */
data class SubmissionFinding(
    val check: String,
    val code: String,
    val label: String,
    val message: String,
    val ruleText: String,
    val ruleUrl: String,
    val file: String? = null,
    val line: Int? = null,
    val page: Int? = null,
    val evidence: String? = null
) {
    /** `file:line`, the file, `page N`, or nothing. */
    val place: String get() = when {
        file != null -> file + (line?.let { ":$it" } ?: "")
        page != null -> "page $page"
        else -> ""
    }

    fun toJson(): JsonObject = buildJsonObject {
        put("check", check); put("code", code); put("label", label); put("message", message)
        putJsonObject("rule") { put("text", ruleText); put("url", ruleUrl) }
        put("file", file); put("line", line); put("page", page); put("evidence", evidence)
    }
}

/** The report `acadus-kb submit-check --json` prints. The IDE adds its `results` findings with [plus]. */
data class SubmissionReport(
    val venueId: String,
    val venueName: String,
    val read: String,
    val guide: String,
    /** The venue object as printed. */
    val venue: JsonObject,
    /** The folder the findings' files are relative to. */
    val project: String,
    val tex: String,
    /** The `.tex` files of the manuscript, relative to [project]. */
    val files: List<String>,
    val pdfPath: String?,
    val pdfStale: Boolean,
    val pdf: JsonElement,
    val warnings: List<String>,
    val findings: List<SubmissionFinding>,
    val notes: List<String>,
    val notChecked: List<String>
) {
    fun count(label: String): Int = findings.count { it.label == label }

    /** "NeurIPS 2026", from "NeurIPS 2026, main track submission". */
    val shortName: String get() = venueName.substringBefore(',')

    fun summary(): String =
        if (findings.isEmpty()) "No findings for $shortName."
        else "${findings.size} finding${if (findings.size == 1) "" else "s"} for $shortName: ${count(WRONG)} wrong, " +
            "${count(LOOKS_WRONG)} looks wrong, ${count(COULD_NOT_VERIFY)} could not be verified."

    /** This report with more findings, in the order acadus-kb uses (label first, then check and place). */
    fun plus(more: List<SubmissionFinding>, moreNotes: List<String> = emptyList(), moreNotChecked: List<String> = emptyList()): SubmissionReport = copy(
        findings = (findings + more).sortedWith(
            compareBy<SubmissionFinding>({ LABELS.indexOf(it.label) }, { CHECKS.indexOf(it.check) }, { it.file.orEmpty() }, { it.line ?: 0 }, { it.page ?: 0 })
        ),
        notes = notes + moreNotes,
        notChecked = notChecked + moreNotChecked
    )

    /** The report in the shape acadus-kb prints it, for the MCP tool. */
    fun toJson(): JsonObject = buildJsonObject {
        put("status", if (findings.isEmpty()) "success" else "issues")
        put("venue", venue)
        put("project", project); put("tex", tex)
        putJsonArray("files") { files.forEach { add(JsonPrimitive(it)) } }
        put("pdf", pdf)
        putJsonArray("warnings") { warnings.forEach { add(JsonPrimitive(it)) } }
        put("findings", JsonArray(findings.map { it.toJson() }))
        putJsonArray("notes") { notes.forEach { add(JsonPrimitive(it)) } }
        putJsonArray("not_checked") { notChecked.forEach { add(JsonPrimitive(it)) } }
        putJsonObject("summary") { LABELS.forEach { put(it, count(it)) } }
    }

    companion object {
        const val WRONG = "wrong"
        const val LOOKS_WRONG = "looks_wrong"
        const val COULD_NOT_VERIFY = "could_not_verify"
        val LABELS = listOf(WRONG, LOOKS_WRONG, COULD_NOT_VERIFY)
        val CHECKS = listOf("pages", "format", "anonymity", "sections", "references", "leftovers", "results")

        /** Reads the report; null when [json] is not one (acadus-kb printed no report). */
        fun parse(json: JsonObject?): SubmissionReport? {
            val venue = json?.get("venue") as? JsonObject ?: return null
            val findings = (json["findings"] as? JsonArray)?.mapNotNull { (it as? JsonObject)?.let(::finding) } ?: return null
            val pdf = json["pdf"] as? JsonObject
            return SubmissionReport(
                venueId = text(venue["id"]).orEmpty(),
                venueName = text(venue["name"]).orEmpty(),
                read = text(venue["read"]).orEmpty(),
                guide = text(venue["guide"]).orEmpty(),
                venue = venue,
                project = text(json["project"]).orEmpty(),
                tex = text(json["tex"]).orEmpty(),
                files = texts(json["files"]),
                pdfPath = text(pdf?.get("path")),
                pdfStale = (pdf?.get("stale") as? JsonPrimitive)?.booleanOrNull == true,
                pdf = json["pdf"] ?: kotlinx.serialization.json.JsonNull,
                warnings = texts(json["warnings"]),
                findings = findings,
                notes = texts(json["notes"]),
                notChecked = texts(json["not_checked"])
            )
        }

        /** Reads `submit-check --venues --json`; null when [json] is not that. */
        fun parseVenues(json: JsonObject?): SubmissionVenues? {
            val list = json?.get("venues") as? JsonArray ?: return null
            val venues = list.mapNotNull { element ->
                val o = element as? JsonObject ?: return@mapNotNull null
                SubmissionVenue(
                    id = text(o["id"]) ?: return@mapNotNull null,
                    name = text(o["name"]).orEmpty(),
                    year = (o["year"] as? JsonPrimitive)?.intOrNull ?: 0,
                    read = text(o["read"]).orEmpty(),
                    old = (o["old"] as? JsonPrimitive)?.booleanOrNull == true
                )
            }
            return SubmissionVenues(venues, text(json["guess"]))
        }

        private fun finding(o: JsonObject): SubmissionFinding {
            val rule = o["rule"] as? JsonObject
            return SubmissionFinding(
                check = text(o["check"]).orEmpty(),
                code = text(o["code"]).orEmpty(),
                label = text(o["label"]).orEmpty(),
                message = text(o["message"]).orEmpty(),
                ruleText = text(rule?.get("text")).orEmpty(),
                ruleUrl = text(rule?.get("url")).orEmpty(),
                file = text(o["file"]),
                line = (o["line"] as? JsonPrimitive)?.intOrNull,
                page = (o["page"] as? JsonPrimitive)?.intOrNull,
                evidence = text(o["evidence"])
            )
        }

        private fun text(e: JsonElement?): String? = (e as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotEmpty() }

        private fun texts(e: JsonElement?): List<String> = (e as? JsonArray)?.mapNotNull { text(it) }.orEmpty()
    }
}
