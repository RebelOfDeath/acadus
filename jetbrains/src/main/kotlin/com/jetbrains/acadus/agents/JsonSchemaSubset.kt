package com.jetbrains.acadus.agents

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Checks a JSON value against a small subset of JSON Schema, and pulls the JSON out of a model reply.
 *
 * No JSON Schema library ships with the IDE, and the replies the plugin asks for are small objects.
 * The subset is:
 * - `type`: `object`, `array`, `string`, `number`, `integer`, `boolean`, `null`, or an array of those
 * - `required`: names an object must have
 * - `properties`: a schema per property. Properties not listed are allowed
 * - `enum`: the allowed values
 * - `items`: one schema for every array element
 *
 * Every other keyword is ignored, so a schema that uses more than the subset is checked less
 * strictly, never more.
 */
object JsonSchemaSubset {

    /** The violations, each as a path and a message. Empty means the value satisfies the schema. */
    fun validate(schema: JsonElement, value: JsonElement): List<String> {
        val errors = mutableListOf<String>()
        check(schema, value, "$", errors)
        return errors
    }

    private fun check(schema: JsonElement, value: JsonElement, path: String, errors: MutableList<String>) {
        val spec = schema as? JsonObject ?: return

        spec["type"]?.let { type ->
            val allowed = when (type) {
                is JsonPrimitive -> listOf(type.content)
                is JsonArray -> type.mapNotNull { (it as? JsonPrimitive)?.content }
                else -> emptyList()
            }
            if (allowed.isNotEmpty() && allowed.none { matchesType(it, value) }) {
                errors += "$path: expected ${allowed.joinToString(" or ")}, got ${typeName(value)}"
                return
            }
        }

        (spec["enum"] as? JsonArray)?.let { allowedValues ->
            if (allowedValues.none { it == value }) {
                errors += "$path: must be one of ${allowedValues.joinToString(", ")}"
            }
        }

        if (value is JsonObject) {
            (spec["required"] as? JsonArray)?.forEach { name ->
                val key = (name as? JsonPrimitive)?.content ?: return@forEach
                if (key !in value) errors += "$path: missing required property \"$key\""
            }
            (spec["properties"] as? JsonObject)?.forEach { (key, propertySchema) ->
                value[key]?.let { check(propertySchema, it, "$path.$key", errors) }
            }
        }

        if (value is JsonArray) {
            spec["items"]?.let { itemSchema ->
                value.forEachIndexed { index, item -> check(itemSchema, item, "$path[$index]", errors) }
            }
        }
    }

    private fun matchesType(type: String, value: JsonElement): Boolean = when (type) {
        "object" -> value is JsonObject
        "array" -> value is JsonArray
        "string" -> value is JsonPrimitive && value.isString
        "boolean" -> value is JsonPrimitive && !value.isString && (value.content == "true" || value.content == "false")
        "null" -> value is JsonNull
        "number" -> isNumber(value)
        "integer" -> isNumber(value) && (value as JsonPrimitive).content.toDoubleOrNull()
            ?.let { it == Math.floor(it) && !it.isInfinite() } == true
        else -> false
    }

    private fun isNumber(value: JsonElement): Boolean =
        value is JsonPrimitive && !value.isString && value !is JsonNull && value.content.toDoubleOrNull() != null

    private fun typeName(value: JsonElement): String = when {
        value is JsonNull -> "null"
        value is JsonObject -> "object"
        value is JsonArray -> "array"
        value is JsonPrimitive && value.isString -> "string"
        isNumber(value) -> "number"
        else -> "boolean"
    }

    /**
     * The JSON value in [reply]. A reply is often wrapped in a Markdown fence or in a sentence, so
     * this tries the whole text, then a fenced block, then the span from the first `{` to the last
     * `}`, then the span from the first `[` to the last `]`. Null when none of them parses.
     */
    fun extractJson(reply: String): JsonElement? {
        val text = reply.trim()
        parse(text)?.let { return it }
        FENCE.find(text)?.let { match -> parse(match.groupValues[1].trim())?.let { return it } }
        for ((open, close) in listOf('{' to '}', '[' to ']')) {
            val start = text.indexOf(open)
            val end = text.lastIndexOf(close)
            if (start >= 0 && end > start) parse(text.substring(start, end + 1))?.let { return it }
        }
        return null
    }

    private val FENCE = Regex("```(?:json|JSON)?\\s*\\n(.*?)```", RegexOption.DOT_MATCHES_ALL)

    private fun parse(text: String): JsonElement? =
        if (text.isEmpty()) null else runCatching { Json.parseToJsonElement(text) }.getOrNull()
}
