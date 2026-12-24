package io.acadus.engine.kb

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

/** The cases that this plugin and the TypeScript core (`typedNumbers.test.ts`) share. */
class TypedNumbersTest {

    private val shared =
        Json.parseToJsonElement(File("../vscode/packages/test-fixtures/fixtures/typed-numbers/cases.json").readText()).jsonObject

    private fun texts(e: JsonElement) = e.jsonArray.map { it.jsonPrimitive.content }

    @Test
    fun sharedCases() {
        val cases = shared.getValue("cases").jsonArray
        for (element in cases) {
            val case = element.jsonObject
            val values = (case["values"] ?: shared.getValue("values")).jsonObject.map { it.key to it.value.jsonPrimitive.content }
            val expected = TypedNumbers.Result(
                case.getValue("typed").jsonArray.map { it.jsonObject }.map {
                    TypedNumbers.Typed(it.getValue("line").jsonPrimitive.int, it.getValue("number").jsonPrimitive.content, texts(it.getValue("ids")))
                },
                case.getValue("tables").jsonArray.map { it.jsonObject }.map {
                    TypedNumbers.Table(it.getValue("line").jsonPrimitive.int, it.getValue("count").jsonPrimitive.int, texts(it.getValue("first")))
                }
            )
            val name = case.getValue("name").jsonPrimitive.content
            assertEquals(name, expected, TypedNumbers.scan(texts(case.getValue("text")).joinToString("\n"), values))
        }
    }
}
