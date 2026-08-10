package com.jetbrains.acadus.adapters

import com.jetbrains.acadus.model.BibEntry

/**
 * Whole-entry (not field-level) `.bib` parsing and splicing. Acadus only ever touches the exact
 * block it wrote for a tracked reference, so every other entry — including ones with BibTeX syntax
 * this parser doesn't fully understand — round-trips byte-for-byte instead of risking corruption
 * from a partial re-serialization.
 */
object BibFileParser {

    /** Parses every `@type{key, ...}` block in [text]. `@comment`/`@string`/`@preamble` blocks are skipped. */
    fun parse(text: String): List<BibEntry> {
        val entries = mutableListOf<BibEntry>()
        var i = 0
        while (i < text.length) {
            val at = text.indexOf('@', i)
            if (at == -1) break

            val braceStart = text.indexOf('{', at)
            if (braceStart == -1) break
            val type = text.substring(at + 1, braceStart).trim()

            val braceEnd = findMatchingBrace(text, braceStart)
            if (braceEnd == -1) break

            if (!type.equals("comment", true) && !type.equals("string", true) && !type.equals("preamble", true)) {
                val body = text.substring(braceStart + 1, braceEnd)
                val citeKey = body.substringBefore(',').trim()
                if (citeKey.isNotEmpty()) {
                    entries.add(BibEntry(type = type, citeKey = citeKey, rawText = text.substring(at, braceEnd + 1)))
                }
            }
            i = braceEnd + 1
        }
        return entries
    }

    /** Appends [entryText] at the end of [text], separated by a blank line. */
    fun insertEntry(text: String, entryText: String): String {
        val trimmed = text.trimEnd()
        return if (trimmed.isEmpty()) entryText.trim() + "\n" else "$trimmed\n\n${entryText.trim()}\n"
    }

    /** Removes the entry for [citeKey], if present. Returns [text] unchanged if the key isn't found. */
    fun removeEntry(text: String, citeKey: String): String {
        val entry = parse(text).firstOrNull { it.citeKey == citeKey } ?: return text
        val start = text.indexOf(entry.rawText)
        if (start == -1) return text
        var end = start + entry.rawText.length
        // Absorb one trailing blank-line separator so repeated add/remove doesn't accumulate blank lines.
        while (end < text.length && (text[end] == '\n' || text[end] == '\r')) end++
        return (text.substring(0, start) + text.substring(end)).let {
            if (start == 0) it.trimStart('\n', '\r') else it
        }
    }

    /** Replaces the entry for [citeKey] with [newEntryText] in place. Returns [text] unchanged if the key isn't found. */
    fun replaceEntry(text: String, citeKey: String, newEntryText: String): String {
        val entry = parse(text).firstOrNull { it.citeKey == citeKey } ?: return text
        val start = text.indexOf(entry.rawText)
        if (start == -1) return text
        return text.substring(0, start) + newEntryText.trim() + text.substring(start + entry.rawText.length)
    }

    private fun findMatchingBrace(text: String, openIndex: Int): Int {
        var depth = 0
        for (idx in openIndex until text.length) {
            when (text[idx]) {
                '{' -> depth++
                '}' -> {
                    depth--
                    if (depth == 0) return idx
                }
            }
        }
        return -1
    }
}
