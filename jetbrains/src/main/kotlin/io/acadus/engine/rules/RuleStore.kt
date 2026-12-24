package io.acadus.engine.rules

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/** `.acadus/rules.json` cannot be read, so it is not replaced. */
class RuleStoreException(message: String) : Exception(message)

/** The accepted rules; [problem] is set when the file cannot be read, and then [accepted] is empty. */
class StoredRules(val accepted: List<AcceptedRule>, val problem: String?)

/**
 * Reads and writes the accepted rules of the project at [root]. The file is committed, so that co-authors share
 * what was accepted. TypeScript: `rules/RuleStore.ts`.
 */
class RuleStore(root: File) {

    val file = File(root, PATH)

    fun read(): StoredRules {
        if (!file.exists()) return StoredRules(emptyList(), null)
        val accepted = runCatching { file.readText(Charsets.UTF_8) }.getOrNull()?.let { parse(it) }
        return if (accepted == null) StoredRules(emptyList(), UNREADABLE) else StoredRules(accepted, null)
    }

    /**
     * Accept [added]. An older entry of the same rule is dropped when no sentence of the manuscript has its
     * fingerprint any more ([inUse]). Refuses to replace a file that cannot be read.
     */
    @Synchronized
    fun accept(added: List<AcceptedRule>, inUse: List<AcceptedRule>) {
        if (added.isEmpty()) return
        val stored = read()
        stored.problem?.let { throw RuleStoreException(it) }
        val used = inUse.toSet()
        val touched = added.map { it.rule }.toSet()
        val next = LinkedHashSet(stored.accepted.filter { it.rule !in touched || it in used })
        next.addAll(added)
        writeAtomically(file, format(next))
    }

    companion object {
        /** The file, relative to the project. */
        const val PATH = ".acadus/rules.json"
        const val SCHEMA = "acadus-rules/1"
        const val UNREADABLE = "$PATH cannot be read, so no rule counts as accepted. Fix the file or delete it."

        /** The text of the file: sorted, one entry per line, so that git merges it line by line. */
        fun format(accepted: Collection<AcceptedRule>): String {
            val lines = accepted.sortedWith(compareBy<AcceptedRule> { it.rule }.thenBy { it.sentence })
                .map { "    {\"rule\":${quote(it.rule)},\"sentence\":${quote(it.sentence)}}" }
            val list = if (lines.isEmpty()) "[]" else "[\n${lines.joinToString(",\n")}\n  ]"
            return "{\n  \"schema\": \"$SCHEMA\",\n  \"accepted\": $list\n}\n"
        }

        /** The entries of the file's text, or null when it cannot be read or has another schema. */
        fun parse(text: String): List<AcceptedRule>? {
            val value = runCatching { Json.parseToJsonElement(text) }.getOrNull() as? JsonObject ?: return null
            val accepted = value["accepted"] as? JsonArray ?: return null
            if (string(value["schema"]) != SCHEMA) return null
            return accepted.map { entry ->
                val fields = entry as? JsonObject ?: return null
                AcceptedRule(string(fields["rule"]) ?: return null, string(fields["sentence"]) ?: return null)
            }
        }

        private fun string(element: JsonElement?): String? = (element as? JsonPrimitive)?.takeIf { it.isString }?.content

        /** A JSON string as `JSON.stringify` writes it, so that both IDEs write the same bytes. */
        internal fun quote(text: String): String = buildString {
            append('"')
            text.forEachIndexed { i, c ->
                when {
                    c == '"' -> append("\\\"")
                    c == '\\' -> append("\\\\")
                    c == '\b' -> append("\\b")
                    c == '\u000C' -> append("\\f")
                    c == '\n' -> append("\\n")
                    c == '\r' -> append("\\r")
                    c == '\t' -> append("\\t")
                    c < ' ' || (c.isHighSurrogate() && text.getOrNull(i + 1)?.isLowSurrogate() != true) ||
                        (c.isLowSurrogate() && text.getOrNull(i - 1)?.isHighSurrogate() != true) ->
                        append("\\u").append(c.code.toString(16).padStart(4, '0'))
                    else -> append(c)
                }
            }
            append('"')
        }
    }
}

/** Writes [text] over [file] in one step, creating its folder. */
internal fun writeAtomically(file: File, text: String) {
    val folder = file.parentFile
    folder.mkdirs()
    val temp = File.createTempFile(file.nameWithoutExtension, ".tmp", folder)
    try {
        temp.writeText(text, Charsets.UTF_8)
        try {
            Files.move(temp.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        } catch (_: java.nio.file.AtomicMoveNotSupportedException) {
            Files.move(temp.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING)
        }
    } finally {
        temp.delete()
    }
}
