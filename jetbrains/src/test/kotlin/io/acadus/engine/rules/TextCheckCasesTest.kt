package io.acadus.engine.rules

import junit.framework.TestCase
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File

/** The cases of Check text that this port and the TypeScript one (`textCheckCases.test.ts`) share. */
class TextCheckCasesTest : TestCase() {

    private val cases: JsonObject by lazy {
        Json.parseToJsonElement(File("../vscode/packages/test-fixtures/fixtures/text-rules/check-cases.json").readText()).jsonObject
    }

    private val values: Map<String, RuleValue> by lazy {
        cases.getValue("values").jsonObject.mapValues { (_, value) ->
            when {
                value is JsonPrimitive && value.content == "missing" -> RuleValue.Missing
                value is JsonPrimitive && value.content == "figure" -> RuleValue.Figure
                else -> RuleValue.Value(value.jsonObject.string("raw"), value.jsonObject.string("shown"))
            }
        }
    }

    private val lookup: (String) -> RuleValue = { values[it] ?: RuleValue.Unknown }

    private fun section(name: String) = cases.getValue(name).jsonArray.map { it.jsonObject }
    private fun JsonObject.string(name: String) = getValue(name).jsonPrimitive.content
    private fun JsonObject.number(name: String) = getValue(name).jsonPrimitive.int
    private fun JsonObject.strings(name: String) = getValue(name).jsonArray.map { it.jsonPrimitive.content }
    private fun JsonObject.objects(name: String) = getValue(name).jsonArray.map { it.jsonObject }
    private fun JsonObject.joined(name: String) = strings(name).joinToString("\n")
    private fun read(text: String) = TextCheck.paragraphs(text) { lookup(it) is RuleValue.Value }
    private val firstBatch get() = read(section("paragraphs").first().joined("text"))

    fun testParagraphs() {
        for (case in section("paragraphs")) {
            val text = case.joined("text")
            val expected = case.objects("paragraphs").map { p ->
                listOf(
                    p.number("start"), p.number("end"), p.strings("ids"), p.string("key"),
                    p.objects("sentences").map { it.string("text") to it.strings("rules") }
                )
            }
            val actual = read(text).map { p ->
                listOf(
                    p.start, p.end, p.ids, TextCheck.paragraphKey(p, lookup),
                    p.sentences.map { RuleSentences.normalize(it.text) to it.rules }
                )
            }
            assertEquals(text, expected, actual)
        }
    }

    fun testMessage() {
        val message = cases.getValue("message").jsonObject
        assertEquals(message.strings("lines"), TextCheck.message(firstBatch, message.strings("ids"), lookup).split("\n"))
    }

    fun testReply() {
        val reply = cases.getValue("reply").jsonObject
        val entries = reply.objects("findings").map { CheckReplyFinding(it.string("sentence"), it.string("rule"), it.string("claim")) }
        val expected = reply.getValue("expected").jsonArray.map { list ->
            list.jsonArray.map { it.jsonObject }.map { StoredFinding(it.string("sentence"), it.string("rule"), it.string("claim")) }
        }
        assertEquals(FindingsOfReply(expected, reply.number("unusable")), TextCheck.findings(entries, firstBatch, lookup))
    }

    fun testBatches() {
        for (case in section("batches")) {
            val paragraph = CheckParagraph("x".repeat(case.number("characters")), 0, 0, emptyList(), emptyList())
            val batches = TextCheck.batches(List(case.number("count")) { paragraph }) { it }
            assertEquals(case.getValue("batches").jsonArray.map { it.jsonPrimitive.int }, batches.map { it.size })
        }
    }

    fun testInsert() {
        for (case in section("insert")) {
            val name = case.string("name")
            var text = case.joined("text")
            val insertion = TextCheck.insert(text, case.objects("items").map { RuleAt(it.string("sentence"), it.string("rule")) })
            for (edit in insertion.edits.asReversed()) text = text.substring(0, edit.start) + edit.newText + text.substring(edit.end)
            assertEquals(name, case.getValue("placed").jsonArray.map { it.jsonPrimitive.boolean }, insertion.placed)
            assertEquals(name, case.strings("result"), text.split("\n"))
        }
    }
}
