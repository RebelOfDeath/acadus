package io.acadus.engine.rules

import junit.framework.TestCase
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File

/** The cases of suggested wording that this port and the TypeScript one (`wordingCases.test.ts`) share. */
class WordingCasesTest : TestCase() {

    private val cases: JsonObject by lazy {
        Json.parseToJsonElement(File("../vscode/packages/test-fixtures/fixtures/text-rules/wording-cases.json").readText()).jsonObject
    }

    private val values: Map<String, RuleValue> by lazy {
        cases.getValue("values").jsonObject.mapValues { (_, value) ->
            RuleValue.Value(value.jsonObject.string("raw"), value.jsonObject.string("shown"))
        }
    }

    private val context by lazy { RuleContext({ values[it] ?: RuleValue.Unknown }, emptyList(), values.keys.toList()) }

    private fun section(name: String) = cases.getValue(name).jsonArray.map { it.jsonObject }
    private fun JsonObject.string(name: String) = getValue(name).jsonPrimitive.content
    private fun items(text: String) = Wording.sentences(text, RuleChecker.check(text, context))

    fun testMessages() {
        for (case in section("messages")) {
            val message = Wording.message(items(case.string("text")), context.ids, context.lookup)
            assertEquals(case.string("name"), case.string("message"), message)
        }
    }

    fun testRewordings() {
        for (case in section("rewordings")) {
            val name = case.string("name")
            val text = case.string("text")
            val item = items(text).first()
            val reply = case.getValue("reply").takeIf { it != JsonNull }?.jsonObject?.let { reply ->
                WordingReply(
                    reply.getValue("sentence").jsonPrimitive.int, reply.string("text"),
                    reply.getValue("rules").jsonArray.map { it.jsonPrimitive.content }
                )
            }
            when (val reworded = Wording.rewording(item, reply, context)) {
                is Reworded.Refused -> assertEquals(name, case["reason"]?.jsonPrimitive?.content, reworded.reason)
                is Reworded.Text -> assertEquals(
                    name, case["result"]?.jsonPrimitive?.content,
                    text.substring(0, item.start) + reworded.text + text.substring(item.end)
                )
            }
        }
    }
}
