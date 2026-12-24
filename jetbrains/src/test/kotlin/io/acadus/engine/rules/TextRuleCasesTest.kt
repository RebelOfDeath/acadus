package io.acadus.engine.rules

import junit.framework.TestCase
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File

/** The cases that this port and the TypeScript one (`sharedCases.test.ts`) share. */
class TextRuleCasesTest : TestCase() {

    private val cases: JsonObject by lazy {
        Json.parseToJsonElement(File("../vscode/packages/test-fixtures/fixtures/text-rules/cases.json").readText()).jsonObject
    }

    private fun section(name: String) = cases.getValue(name).jsonArray.map { it.jsonObject }
    private val JsonElement.text get() = jsonPrimitive.content
    private fun JsonObject.string(name: String) = getValue(name).text
    private fun JsonObject.strings(name: String) = getValue(name).jsonArray.map { it.text }
    private fun JsonObject.joined(name: String) = strings(name).joinToString("\n")
    private fun accepted(element: JsonElement) = (element as JsonArray).map {
        AcceptedRule(it.jsonObject.string("rule"), it.jsonObject.string("sentence"))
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

    fun testSyntax() {
        for (case in section("syntax")) {
            val rule = case.string("rule")
            if ("error" !in case) {
                val parsed = RuleParser.parse(rule)
                assertEquals(rule, case.string("canonical"), parsed.canonical)
                assertEquals(rule, case.strings("ids"), parsed.ids)
                assertEquals(rule, parsed.canonical, RuleParser.parse(parsed.canonical).canonical)
                continue
            }
            try {
                RuleParser.parse(rule)
                fail("expected an error for '$rule'")
            } catch (e: RuleSyntaxException) {
                assertEquals(rule, case.string("error"), e.message)
                assertEquals(rule, case.getValue("position").jsonPrimitive.int, e.position)
            }
        }
    }

    fun testEvaluate() {
        for (case in section("evaluate")) {
            val rule = case.string("rule")
            val expected = when (case.string("result")) {
                "cannot_check" -> RuleOutcome.CannotCheck(case.strings("reasons"))
                else -> RuleOutcome.Tested(case.string("result") == "holds", case.strings("warnings"))
            }
            assertEquals(rule, expected, RuleEvaluator.evaluate(RuleParser.parse(rule), lookup))
        }
    }

    fun testSentences() {
        for (case in section("sentences")) {
            val joined = case.joined("text")
            val found = RuleSentences.sentencesIn(joined, 0, joined.length)
            assertEquals(case.strings("sentences"), found.map { RuleSentences.normalize(it.text) })
            found.forEach { assertEquals(it.text, joined.substring(it.start, it.end)) }
        }
    }

    fun testTexts() {
        for (case in section("texts")) {
            val name = case.string("name")
            val joined = case.joined("text")
            val checked = RuleChecker.check(joined, RuleContext(lookup, accepted(case.getValue("accepted"))))
            val expected = case.getValue("rules").jsonArray.map { it.jsonObject }.map {
                listOf(
                    it.getValue("line").jsonPrimitive.int, it.string("state"), it.string("message"),
                    it.getValue("sentence").takeIf { s -> s != JsonNull }?.text, it["errorAt"]?.jsonPrimitive?.int
                )
            }
            val actual = checked.map {
                listOf(
                    RuleSentences.lineAt(joined, it.comment.commentStart), it.state.wireName, it.message,
                    it.comment.sentence?.let { s -> RuleSentences.normalize(s.text) }, it.errorAt
                )
            }
            assertEquals(name, expected, actual)
        }
    }

    fun testStore() {
        for (case in section("store")) {
            val file = case.string("file")
            assertEquals(file, RuleStore.format(accepted(case.getValue("accepted"))))
            assertEquals(file, RuleStore.format(RuleStore.parse(file)!!))
        }
    }

    fun testStoreEscapesAsJsonStringifyDoes() {
        val entry = AcceptedRule("a\"\\\b\u000C\n\r\t\u0001\u2028/<", "\uD83D\uDE00\uD800")
        assertTrue(
            RuleStore.format(listOf(entry)),
            "{\"rule\":\"a\\\"\\\\\\b\\f\\n\\r\\t\\u0001\u2028/<\",\"sentence\":\"\uD83D\uDE00\\ud800\"}" in RuleStore.format(listOf(entry))
        )
        assertNull(RuleStore.parse("{\"schema\":\"acadus-rules/2\",\"accepted\":[]}"))
        assertNull(RuleStore.parse("{\"schema\":\"acadus-rules/1\",\"accepted\":[{\"rule\":1,\"sentence\":\"x\"}]}"))
    }
}
