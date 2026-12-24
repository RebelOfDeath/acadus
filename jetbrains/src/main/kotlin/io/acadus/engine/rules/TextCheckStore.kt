package io.acadus.engine.rules

import io.acadus.engine.ensureGitignoreEntry
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.File

/**
 * What Check text read and found, until a person decides. [read] maps a paragraph key to what its reading found
 * (an empty list says that the paragraph was read and needs nothing). [dismissed] are findings a person turned down.
 */
data class TextCheckState(
    val read: Map<String, List<StoredFinding>> = emptyMap(),
    val dismissed: List<StoredFinding> = emptyList()
)

/** Reads and writes the cache of Check text of the project at [root]. TypeScript: `rules/TextCheckStore.ts`. */
class TextCheckStore(private val root: File) {

    private val file = File(root, PATH)

    /** A file that cannot be read is an empty cache: its paragraphs are read again. */
    fun read(): TextCheckState = parse(runCatching { file.readText(Charsets.UTF_8) }.getOrDefault(""))

    fun write(state: TextCheckState) {
        // A project from before this file existed has no entry for it.
        if (!file.exists()) ensureGitignoreEntry(root, PATH)
        writeAtomically(file, format(state))
    }

    companion object {
        /** The file, relative to the project. A cache of this machine, ignored by git. */
        const val PATH = ".acadus/text-check.json"
        const val SCHEMA = "acadus-text-check/1"

        /** The text of the file, laid out as `JSON.stringify(state, null, 2)` does it. */
        fun format(state: TextCheckState): String {
            fun finding(f: StoredFinding, indent: String) = "$indent{\n" +
                "$indent  \"sentence\": ${RuleStore.quote(f.sentence)},\n" +
                "$indent  \"rule\": ${RuleStore.quote(f.rule)},\n" +
                "$indent  \"claim\": ${RuleStore.quote(f.claim)}\n" +
                "$indent}"
            fun list(findings: List<StoredFinding>, indent: String) =
                if (findings.isEmpty()) "[]" else findings.joinToString(",\n", "[\n", "\n$indent]") { finding(it, "$indent  ") }
            val read = if (state.read.isEmpty()) "{}" else state.read.entries.joinToString(",\n", "{\n", "\n  }") {
                "    ${RuleStore.quote(it.key)}: ${list(it.value, "    ")}"
            }
            return "{\n  \"schema\": \"$SCHEMA\",\n  \"read\": $read,\n  \"dismissed\": ${list(state.dismissed, "  ")}\n}\n"
        }

        fun parse(text: String): TextCheckState {
            val value = runCatching { Json.parseToJsonElement(text) }.getOrNull() as? JsonObject ?: return TextCheckState()
            val read = value["read"] as? JsonObject
            if (string(value["schema"]) != SCHEMA || read == null) return TextCheckState()
            val entries = LinkedHashMap<String, List<StoredFinding>>()
            for ((key, list) in read) findingsIn(list)?.let { entries[key] = it }
            return TextCheckState(entries, findingsIn(value["dismissed"]).orEmpty())
        }

        private fun findingsIn(element: JsonElement?): List<StoredFinding>? {
            val list = element as? JsonArray ?: return null
            return list.map { entry ->
                val fields = entry as? JsonObject ?: return null
                StoredFinding(
                    string(fields["sentence"]) ?: return null,
                    string(fields["rule"]) ?: return null,
                    string(fields["claim"]) ?: return null
                )
            }
        }

        private fun string(element: JsonElement?): String? = (element as? JsonPrimitive)?.takeIf { it.isString }?.content
    }
}
