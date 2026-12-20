package com.jetbrains.acadus.engine

import kotlinx.serialization.json.*
import java.util.Locale

/**
 * Restricted JSONPath evaluator: supports only dotted keys and array indexes.
 * Example selectors: "$.accuracy", "$.results[0].value", "json:.nested.key"
 *
 * Accepts both the "$" JSONPath prefix and the "json:" prefix used in the
 * manifest docs/scaffolder templates — they're the same syntax, just two
 * conventions that grew independently.
 */
/** A format that the run format does not fix and so does not hash; see [JsonSelector.formatValueStrict]. */
class UnsupportedFormatException(message: String) : IllegalArgumentException(message)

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

    /**
     * Turns the extracted text into the value a binding shows (`docs/run-format.md`, "Formats").
     * Text that is not a number, or no format, leaves the text as it is; wherever
     * `String.format` throws, the text stays too. Formatting is done under `Locale.ROOT`, so a
     * machine set to a locale with a `,` decimal separator writes the same value as any other.
     * Any Java conversion is allowed here; [formatValueStrict] is the form that is hashed.
     */
    fun formatValue(raw: String, format: String?): String = format(raw, format, strict = false)

    /**
     * [formatValue] for what an output hash covers: it refuses ([UnsupportedFormatException]) a
     * format whose conversion is outside the set the run format fixes (literal text, `%%`, and
     * `%[flags][width][.precision]f` with the flags `-`, `+`, space, `0`, `,`, `(`; the date and time conversions `%t` and `%T`, the `#` flag, the `<` flag, and argument indexes are refused), since another
     * implementation could not reproduce the value.
     */
    @Throws(UnsupportedFormatException::class)
    fun formatValueStrict(raw: String, format: String?): String = format(raw, format, strict = true)

    private val SPEC = Regex("%(\\d+\\$)?([-#+ 0,(<]*)(\\d+)?(\\.\\d+)?([a-zA-Z%])")

    private fun requireSupported(format: String) {
        for (m in SPEC.findAll(format)) {
            val (index, flags, _, _, conversion) = m.destructured
            val c = conversion.single()
            when {
                c in "sSbBhHeEgGaAntT" -> throw UnsupportedFormatException("The format conversion %$c in '$format' is not supported: only %f is, with the flags - + space 0 , (.")
                index.isNotEmpty() || '<' in flags -> throw UnsupportedFormatException("An argument index or the < flag in the format '$format' is not supported.")
                '#' in flags -> throw UnsupportedFormatException("The # flag in the format '$format' is not supported.")
            }
        }
    }

    private fun format(raw: String, format: String?, strict: Boolean): String {
        if (format == null) return raw
        val number = raw.toDoubleOrNull() ?: return raw
        return try {
            // printf patterns ("%.4f", "%.1f%%") go straight to String.format; checking the
            // suffix first sent "%.4f" down the ".Nf" branch, which fell back to 2 decimals.
            if (format.startsWith("%")) {
                if (strict) requireSupported(format)
                String.format(Locale.ROOT, format, number)
            } else if (format.endsWith("%")) {
                val spec = format.dropLast(1)
                val precision = spec.removePrefix(".").toIntOrNull() ?: 2
                val formatted = String.format(Locale.ROOT, "%.${precision}f", number * 100)
                "$formatted%"
            } else if (format.endsWith("f")) {
                val precision = format.removePrefix(".").dropLast(1).toIntOrNull() ?: 2
                String.format(Locale.ROOT, "%.${precision}f", number)
            } else {
                if (strict) requireSupported(format)
                String.format(Locale.ROOT, format, number)
            }
        } catch (e: UnsupportedFormatException) {
            throw e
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
