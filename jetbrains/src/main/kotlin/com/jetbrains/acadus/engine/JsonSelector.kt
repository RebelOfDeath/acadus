package com.jetbrains.acadus.engine

import kotlinx.serialization.json.*

/**
 * Restricted JSONPath evaluator: supports only dotted keys and array indexes.
 * Example selectors: "$.accuracy", "$.results[0].value", "json:.nested.key"
 *
 * Accepts both the "$" JSONPath prefix and the "json:" prefix used in the
 * manifest docs/scaffolder templates — they're the same syntax, just two
 * conventions that grew independently.
 */
object JsonSelector {

    fun extract(json: String, selector: String): String? {
        val root = try {
            Json.parseToJsonElement(json)
        } catch (_: Exception) {
            return null
        }

        val parts = parseSelector(selector) ?: return null
        var current: JsonElement = root

        for (part in parts) {
            current = when (part) {
                is SelectorPart.Key -> {
                    (current as? JsonObject)?.get(part.name) ?: return null
                }
                is SelectorPart.Index -> {
                    (current as? JsonArray)?.getOrNull(part.index) ?: return null
                }
            }
        }

        return when (current) {
            is JsonPrimitive -> current.content
            else -> current.toString()
        }
    }

    fun formatValue(raw: String, format: String?): String {
        if (format == null) return raw
        val number = raw.toDoubleOrNull() ?: return raw
        return try {
            // printf patterns ("%.4f", "%.1f%%") go straight to String.format; checking the
            // suffix first sent "%.4f" down the ".Nf" branch, which fell back to 2 decimals.
            if (format.startsWith("%")) {
                String.format(format, number)
            } else if (format.endsWith("%")) {
                val spec = format.dropLast(1)
                val precision = spec.removePrefix(".").toIntOrNull() ?: 2
                val formatted = String.format("%.${precision}f", number * 100)
                "$formatted%"
            } else if (format.endsWith("f")) {
                val precision = format.removePrefix(".").dropLast(1).toIntOrNull() ?: 2
                String.format("%.${precision}f", number)
            } else {
                String.format(format, number)
            }
        } catch (_: Exception) {
            raw
        }
    }

    private sealed class SelectorPart {
        data class Key(val name: String) : SelectorPart()
        data class Index(val index: Int) : SelectorPart()
    }

    private fun parseSelector(selector: String): List<SelectorPart>? {
        var s = selector.trim()
        s = when {
            s.startsWith("json:") -> s.removePrefix("json:")
            s.startsWith("$") -> s.removePrefix("$")
            else -> return null
        }
        if (s.isEmpty()) return emptyList()

        val parts = mutableListOf<SelectorPart>()
        var i = 0

        while (i < s.length) {
            when (s[i]) {
                '.' -> {
                    i++
                    val start = i
                    while (i < s.length && s[i] != '.' && s[i] != '[') i++
                    if (i == start) return null
                    parts.add(SelectorPart.Key(s.substring(start, i)))
                }
                '[' -> {
                    i++
                    val start = i
                    while (i < s.length && s[i] != ']') i++
                    if (i >= s.length) return null
                    val idx = s.substring(start, i).toIntOrNull() ?: return null
                    parts.add(SelectorPart.Index(idx))
                    i++ // skip ']'
                }
                else -> return null
            }
        }

        return parts
    }
}
