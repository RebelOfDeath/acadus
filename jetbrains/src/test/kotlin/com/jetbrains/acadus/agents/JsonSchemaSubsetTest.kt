package com.jetbrains.acadus.agents

import junit.framework.TestCase
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

class JsonSchemaSubsetTest : TestCase() {

    private fun errors(schema: String, value: String) =
        JsonSchemaSubset.validate(Json.parseToJsonElement(schema), Json.parseToJsonElement(value))

    fun testMatchingObjectHasNoErrors() {
        assertTrue(errors("""{"type":"object","required":["a"],"properties":{"a":{"type":"integer"}}}""", """{"a":1,"extra":true}""").isEmpty())
    }

    fun testMissingRequiredProperty() {
        val e = errors("""{"type":"object","required":["a","b"]}""", """{"a":1}""")
        assertEquals(listOf("$: missing required property \"b\""), e)
    }

    fun testWrongTypeIsReportedWithItsPath() {
        val e = errors("""{"type":"object","properties":{"list":{"type":"array","items":{"type":"string"}}}}""", """{"list":["x",2]}""")
        assertEquals(listOf("$.list[1]: expected string, got number"), e)
    }

    fun testIntegerRejectsFractionsButNumberAcceptsThem() {
        assertFalse(errors("""{"type":"integer"}""", "1.5").isEmpty())
        assertTrue(errors("""{"type":"integer"}""", "2.0").isEmpty())
        assertTrue(errors("""{"type":"number"}""", "1.5").isEmpty())
        assertFalse(errors("""{"type":"number"}""", "\"1.5\"").isEmpty())
    }

    fun testTypeListAndNull() {
        assertTrue(errors("""{"type":["string","null"]}""", "null").isEmpty())
        assertTrue(errors("""{"type":["string","null"]}""", "\"x\"").isEmpty())
        assertFalse(errors("""{"type":["string","null"]}""", "3").isEmpty())
    }

    fun testBooleanIsNotAString() {
        assertFalse(errors("""{"type":"string"}""", "true").isEmpty())
        assertTrue(errors("""{"type":"boolean"}""", "true").isEmpty())
        assertFalse(errors("""{"type":"boolean"}""", "\"true\"").isEmpty())
    }

    fun testEnum() {
        assertTrue(errors("""{"enum":["a","b"]}""", "\"a\"").isEmpty())
        assertFalse(errors("""{"enum":["a","b"]}""", "\"c\"").isEmpty())
    }

    fun testUnknownKeywordsAreIgnored() {
        assertTrue(errors("""{"type":"string","minLength":10,"pattern":"^x"}""", "\"a\"").isEmpty())
    }

    fun testExtractFromPlainFencedAndProseWrappedReplies() {
        fun a(text: String) = (JsonSchemaSubset.extractJson(text) as JsonObject)["a"]!!.jsonPrimitive.content
        assertEquals("1", a("""{"a":1}"""))
        assertEquals("1", a("```json\n{\"a\":1}\n```"))
        assertEquals("1", a("Sure. Here it is: {\"a\":1} Hope that helps."))
    }

    fun testExtractGivesNullWhenThereIsNoJson() {
        assertNull(JsonSchemaSubset.extractJson(""))
        assertNull(JsonSchemaSubset.extractJson("nothing to see {here"))
        assertNull(JsonSchemaSubset.extractJson("{not json} and more {still not}"))
    }

    fun testExtractAcceptsAnArray() {
        assertEquals(2, JsonSchemaSubset.extractJson("result: [1, 2]")!!.let { (it as kotlinx.serialization.json.JsonArray).size })
    }

    fun testSchemaFromObjectRoundTrips() {
        val schema = AgentOutput.JsonSchema(Json.parseToJsonElement("""{"type":"object"}""").jsonObject)
        assertEquals("object", schema.parsed()!!.jsonObject["type"]!!.jsonPrimitive.content)
    }
}
