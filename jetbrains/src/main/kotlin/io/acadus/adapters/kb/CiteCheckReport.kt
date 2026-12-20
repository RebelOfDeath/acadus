package io.acadus.adapters.kb

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull

/** One field that differs between a `.bib` entry and the record acadus-kb found: [bib] and [found] as readable text. */
data class CiteDifference(val field: String, val bib: String, val found: String)

/** What `acadus-kb cite-check` said about one entry (status verified, mismatch, not_found, or skipped). */
data class CiteEntry(
    val key: String,
    val status: String,
    val reason: String,
    val differences: List<CiteDifference>,
    /** The title of the record that matched ([found]) or, for a not_found entry, the closest one, with its year. */
    val foundTitle: String?,
    val closestTitle: String?,
    /** Whether a knowledge base was checked, and the paper in it, when it holds this one. */
    val inKb: Boolean?,
    val paperId: String?
) {
    val isProblem: Boolean get() = status == STATUS_MISMATCH || status == STATUS_NOT_FOUND

    /** One line for a list: the key, then the fields that differ or the reason. */
    fun describe(): String = when {
        status == STATUS_MISMATCH && differences.isNotEmpty() ->
            "$key: " + differences.joinToString("; ") { "${it.field} is ${it.bib.ifBlank { "empty" }} in the bibliography, ${it.found.ifBlank { "none" }} in the record" }
        status == STATUS_NOT_FOUND -> "$key: $reason" + (closestTitle?.let { " Closest match: $it." } ?: "")
        else -> "$key: $reason"
    }

    companion object {
        const val STATUS_MISMATCH = "mismatch"
        const val STATUS_NOT_FOUND = "not_found"
    }
}

/** The report `acadus-kb cite-check --json` prints, with the original JSON kept in [raw] for the MCP tool. */
data class CiteCheckReport(
    val status: String,
    val total: Int,
    val verified: Int,
    val mismatch: Int,
    val notFound: Int,
    val skipped: Int,
    val inKb: Int?,
    val offline: Boolean,
    val lookupErrors: Int,
    val entries: List<CiteEntry>,
    val raw: JsonObject
) {
    val problems: List<CiteEntry> get() = entries.filter { it.isProblem }
    val clean: Boolean get() = mismatch == 0 && notFound == 0

    /** The one-line result shown in the notification. */
    fun summary(): String = buildString {
        if (clean) append("All $total entries checked: $verified verified")
        else append("$total entries checked: $verified verified, $mismatch with differences, $notFound not found")
        if (skipped > 0) append(", $skipped skipped")
        if (clean) append(", no problems")
        append('.')
        if (inKb != null) append(" $inKb in the knowledge base.")
        if (offline) append(" Offline: knowledge base and cache only.")
        else if (lookupErrors > 0) append(" $lookupErrors lookups failed; those entries show as not found.")
    }

    companion object {
        /** Reads the report; null when [json] is not one (the failure case, where acadus-kb printed no report). */
        fun parse(json: JsonObject?): CiteCheckReport? {
            if (json == null) return null
            val summary = json["summary"] as? JsonObject ?: return null
            val entries = (json["entries"] as? JsonArray)?.mapNotNull { (it as? JsonObject)?.let(::entry) } ?: return null
            fun int(key: String) = (summary[key] as? JsonPrimitive)?.intOrNull ?: 0
            return CiteCheckReport(
                status = text(json["status"]) ?: "success",
                total = int("total"), verified = int("verified"), mismatch = int("mismatch"),
                notFound = int("not_found"), skipped = int("skipped"),
                inKb = (summary["in_kb"] as? JsonPrimitive)?.intOrNull,
                offline = (json["offline"] as? JsonPrimitive)?.contentOrNull == "true",
                lookupErrors = int("lookup_errors"),
                entries = entries, raw = json
            )
        }

        private fun entry(o: JsonObject): CiteEntry {
            val kb = o["kb"] as? JsonObject
            val found = o["found"] as? JsonObject
            val closest = o["closest"] as? JsonObject
            return CiteEntry(
                key = text(o["key"]).orEmpty(),
                status = text(o["status"]).orEmpty(),
                reason = text(o["reason"]).orEmpty(),
                differences = (o["differences"] as? JsonArray)?.mapNotNull { (it as? JsonObject)?.let(::difference) }.orEmpty(),
                foundTitle = text(found?.get("title")),
                closestTitle = closest?.let { c -> text(c["title"])?.let { t -> t + (text(c["year"])?.let { y -> " ($y)" } ?: "") } },
                inKb = kb?.let { (it["in_kb"] as? JsonPrimitive)?.contentOrNull == "true" },
                paperId = text(kb?.get("paper_id"))
            )
        }

        private fun difference(o: JsonObject) = CiteDifference(text(o["field"]).orEmpty(), text(o["bib"]).orEmpty(), text(o["found"]).orEmpty())

        /** A string as it is, a list joined with commas, a number as written; empty and null are null. */
        private fun text(e: JsonElement?): String? = when (e) {
            null, JsonNull -> null
            is JsonPrimitive -> e.contentOrNull?.takeIf { it.isNotEmpty() }
            is JsonArray -> e.mapNotNull { text(it) }.joinToString(", ").takeIf { it.isNotEmpty() }
            else -> e.toString()
        }
    }
}
