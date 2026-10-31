package com.jetbrains.acadus.implementation

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import java.io.File

/**
 * Validates JSON against the part of JSON Schema 2020-12 that acadus-exp's implementation record
 * schema uses: `$ref` into `$defs`, `type`, `const`, `enum`, `pattern`, `minLength`, `maxLength`,
 * `minimum`, `maxItems`, `required`, `properties`, `items`, `oneOf`, and `allOf` with `if` and `then`.
 * Any other keyword fails the check, so a schema change in acadus-exp cannot pass unnoticed.
 */
class SchemaCheck(private val root: JsonObject) {

    private val known = setOf(
        "\$schema", "\$id", "title", "description", "type", "required", "properties", "items", "enum", "const", "pattern",
        "minLength", "maxLength", "minimum", "maxItems", "oneOf", "allOf", "if", "then", "\$ref", "\$defs"
    )

    fun validate(value: JsonElement): List<String> = mutableListOf<String>().also { check(root, value, "$", it) }

    private fun resolve(ref: String): JsonObject {
        require(ref.startsWith("#/")) { "unsupported \$ref $ref" }
        var node: JsonElement = root
        for (part in ref.removePrefix("#/").split('/')) node = (node as JsonObject)[part] ?: error("no $ref")
        return node as JsonObject
    }

    private fun check(schema: JsonObject, value: JsonElement, path: String, errors: MutableList<String>) {
        val unknown = schema.keys - known
        if (unknown.isNotEmpty()) errors += "$path: the checker does not support $unknown"
        (schema["\$ref"] as? JsonPrimitive)?.let { check(resolve(it.content), value, path, errors) }
        schema["type"]?.let { t ->
            val types = if (t is JsonArray) t.map { (it as JsonPrimitive).content } else listOf((t as JsonPrimitive).content)
            if (types.none { matches(it, value) }) { errors += "$path: expected $types"; return }
        }
        schema["const"]?.let { if (it != value) errors += "$path: must be $it" }
        (schema["enum"] as? JsonArray)?.let { if (value !in it) errors += "$path: not one of $it" }
        if (value is JsonPrimitive && value.isString) {
            (schema["pattern"] as? JsonPrimitive)?.let { if (!Regex(it.content).containsMatchIn(value.content)) errors += "$path: '${value.content}' does not match ${it.content}" }
            (schema["minLength"] as? JsonPrimitive)?.intOrNull?.let { if (value.content.length < it) errors += "$path: shorter than $it" }
            (schema["maxLength"] as? JsonPrimitive)?.intOrNull?.let { if (value.content.length > it) errors += "$path: longer than $it" }
        }
        if (value is JsonPrimitive && !value.isString) (schema["minimum"] as? JsonPrimitive)?.doubleOrNull?.let { m -> value.doubleOrNull?.let { if (it < m) errors += "$path: below $m" } }
        if (value is JsonArray) {
            (schema["maxItems"] as? JsonPrimitive)?.intOrNull?.let { if (value.size > it) errors += "$path: more than $it items" }
            (schema["items"] as? JsonObject)?.let { s -> value.forEachIndexed { i, v -> check(s, v, "$path[$i]", errors) } }
        }
        if (value is JsonObject) {
            (schema["required"] as? JsonArray)?.forEach { k -> if ((k as JsonPrimitive).content !in value) errors += "$path: missing ${k.content}" }
            (schema["properties"] as? JsonObject)?.forEach { (k, s) -> value[k]?.let { check(s as JsonObject, it, "$path.$k", errors) } }
        }
        (schema["oneOf"] as? JsonArray)?.let { alts ->
            val passing = alts.count { mutableListOf<String>().also { e -> check(it as JsonObject, value, path, e) }.isEmpty() }
            if (passing != 1) errors += "$path: matches $passing of the oneOf alternatives"
        }
        (schema["allOf"] as? JsonArray)?.forEach { part ->
            val p = part as JsonObject
            val cond = p["if"] as? JsonObject
            if (cond != null) {
                val applies = mutableListOf<String>().also { check(cond, value, path, it) }.isEmpty()
                if (applies) (p["then"] as? JsonObject)?.let { check(it, value, path, errors) }
            } else check(p, value, path, errors)
        }
    }

    private fun matches(type: String, v: JsonElement) = when (type) {
        "object" -> v is JsonObject
        "array" -> v is JsonArray
        "string" -> v is JsonPrimitive && v.isString
        "integer" -> v is JsonPrimitive && !v.isString && v.intOrNull != null
        "null" -> v is JsonNull
        else -> false
    }

    companion object {
        fun implementationRecord(): SchemaCheck {
            val file = File("src/test/testData/implementation/implementation-1.schema.json")
            return SchemaCheck(Json.parseToJsonElement(file.readText()) as JsonObject)
        }
    }
}
