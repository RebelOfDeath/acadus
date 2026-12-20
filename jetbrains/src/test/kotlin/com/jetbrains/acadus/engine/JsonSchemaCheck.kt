package com.jetbrains.acadus.engine

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull

/**
 * A small JSON Schema (draft 7) checker for the keywords `run-export.schema.json` uses: `$ref`
 * into `definitions`, `type` (one name or several), `const`, `enum`, `pattern`, `minLength`,
 * `maxLength`, `minimum`, `maxItems`, `maxProperties`, `required`, `properties`,
 * `additionalProperties` as a schema, and `items`. No JSON Schema library is on the test
 * classpath (the IDE's own lives in a plugin the build does not depend on), so this reads the real
 * schema file and fails on a keyword it does not know, which keeps it honest if the schema grows.
 */
class JsonSchemaCheck(private val root: JsonObject) {

    private val known = setOf(
        "\$schema", "\$id", "title", "description", "type", "required", "properties", "definitions", "\$ref", "const",
        "enum", "pattern", "minLength", "maxLength", "minimum", "maxItems", "maxProperties", "additionalProperties", "items"
    )

    fun errors(value: JsonElement): List<String> = mutableListOf<String>().also { check(root, value, "", it) }

    private fun check(schema: JsonObject, value: JsonElement, at: String, out: MutableList<String>) {
        val unknown = schema.keys - known
        if (unknown.isNotEmpty()) throw IllegalStateException("The test's schema checker does not know the keywords $unknown at '$at'")
        schema["\$ref"]?.let { ref ->
            val name = ref.jsonPrimitive.content.removePrefix("#/definitions/")
            check(root["definitions"]!!.jsonObject[name]!!.jsonObject, value, at, out)
            return
        }
        schema["type"]?.let { type ->
            val names = if (type is JsonArray) type.map { it.jsonPrimitive.content } else listOf(type.jsonPrimitive.content)
            if (names.none { matches(it, value) }) {
                out += "$at: expected $names, found ${value::class.simpleName} $value"
                return
            }
        }
        schema["const"]?.let { if (it != value) out += "$at: expected the constant $it, found $value" }
        schema["enum"]?.let { if (value !in it.jsonArray) out += "$at: $value is not one of ${it.jsonArray}" }
        if (value is JsonPrimitive && value.isString) {
            val s = value.content
            schema["pattern"]?.let { if (!Regex(it.jsonPrimitive.content).containsMatchIn(s)) out += "$at: '$s' does not match ${it.jsonPrimitive.content}" }
            schema["minLength"]?.let { if (s.length < it.jsonPrimitive.int()) out += "$at: shorter than ${it.jsonPrimitive.int()}" }
            schema["maxLength"]?.let { if (s.length > it.jsonPrimitive.int()) out += "$at: longer than ${it.jsonPrimitive.int()}" }
        }
        if (value is JsonPrimitive && !value.isString) {
            schema["minimum"]?.let { min -> value.doubleOrNull?.let { if (it < min.jsonPrimitive.double()) out += "$at: below $min" } }
        }
        if (value is JsonArray) {
            schema["maxItems"]?.let { if (value.size > it.jsonPrimitive.int()) out += "$at: more than ${it.jsonPrimitive.int()} items" }
            schema["items"]?.let { items -> value.forEachIndexed { i, v -> check(items.jsonObject, v, "$at/$i", out) } }
        }
        if (value is JsonObject) {
            schema["maxProperties"]?.let { if (value.size > it.jsonPrimitive.int()) out += "$at: more than ${it.jsonPrimitive.int()} properties" }
            schema["required"]?.jsonArray?.forEach { r -> if (r.jsonPrimitive.content !in value) out += "$at: missing required '${r.jsonPrimitive.content}'" }
            val props = schema["properties"]?.jsonObject.orEmpty()
            for ((k, v) in value) {
                props[k]?.let { check(it.jsonObject, v, "$at/$k", out) }
                    ?: schema["additionalProperties"]?.let { extra -> if (extra is JsonObject) check(extra, v, "$at/$k", out) }
            }
        }
    }

    private fun matches(type: String, v: JsonElement): Boolean = when (type) {
        "object" -> v is JsonObject
        "array" -> v is JsonArray
        "string" -> v is JsonPrimitive && v.isString
        "boolean" -> v is JsonPrimitive && !v.isString && v.booleanOrNull != null
        "integer" -> v is JsonPrimitive && !v.isString && (v.longOrNull != null || v.intOrNull != null)
        "number" -> v is JsonPrimitive && !v.isString && v.doubleOrNull != null
        "null" -> v is JsonNull
        else -> throw IllegalStateException("unknown type $type")
    }

    private fun JsonElement.int() = jsonPrimitive.content.toInt()
    private fun JsonElement.double() = jsonPrimitive.content.toDouble()
    private fun JsonPrimitive.int() = content.toInt()
}
