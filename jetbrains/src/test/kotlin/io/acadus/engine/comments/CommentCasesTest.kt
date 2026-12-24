package io.acadus.engine.comments

import junit.framework.TestCase
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File

/** The cases that this port and the TypeScript one (`comments/sharedCases.test.ts`) share. */
class CommentCasesTest : TestCase() {

    private val cases: JsonObject by lazy {
        Json.parseToJsonElement(File("../vscode/packages/test-fixtures/fixtures/comments/cases.json").readText()).jsonObject
    }

    private fun section(name: String) = cases.getValue(name).jsonArray.map { it.jsonObject }
    private fun JsonObject.string(name: String) = getValue(name).jsonPrimitive.content
    private fun JsonObject.orNull(name: String) = get(name)?.takeIf { it != JsonNull }?.jsonPrimitive?.content
    private fun JsonObject.number(name: String) = getValue(name).jsonPrimitive.int
    private fun JsonObject.flag(name: String) = getValue(name).jsonPrimitive.boolean

    private fun parsed(value: JsonObject): CommentEvent {
        val result = CommentFormat.parse(value.toString(), value.string("thread"), value.string("id"))
        return result.event ?: error("${value.string("id")}: ${result.problem}")
    }

    fun testState() {
        for (case in section("reducer")) {
            val name = case.string("name")
            val events = case.getValue("events").jsonArray.map { parsed(it.jsonObject) }
            // The order in which the files are read does not matter.
            for (order in listOf(events, events.reversed(), events.drop(1) + events.take(1) + events)) {
                val thread = CommentReducer.reduce("t", order)
                val wanted = case.getValue("expect")
                if (wanted == JsonNull) {
                    assertNull(name, thread)
                    continue
                }
                val expected = wanted.jsonObject
                assertEquals(name, expected.string("status"), thread!!.status)
                assertEquals(name, expected.orNull("resolvedBy"), thread.resolvedBy?.name)
                assertEquals(name, expected.flag("deleted"), thread.deleted)
                assertEquals(
                    name,
                    expected.getValue("messages").jsonArray.map { it.jsonObject }.map {
                        listOf(it.string("id"), it.string("text"), it.flag("deleted"), it.flag("edited"), it.flag("conflict"))
                    },
                    thread.messages.map { listOf(it.id, it.text, it.deleted, it.edited, it.conflict) }
                )
            }
        }
    }

    fun testFiles() {
        for (case in section("files")) {
            val name = case.string("name")
            val result = CommentFormat.parse(case.string("text"), "t", case.string("id"))
            assertEquals(name, case.orNull("problem"), result.problem)
            result.event?.let {
                assertEquals(name, it, CommentFormat.parse(CommentFormat.format(it), "t", it.id).event)
            }
        }
    }

    fun testAnchoring() {
        for (case in section("anchors")) {
            val name = case.string("name")
            val anchor = case.getValue("anchor").jsonObject
            val expected = CommentAnchor(
                anchor.string("file"), anchor.string("quote"), anchor.string("before"), anchor.string("after"),
                anchor.number("occurrence"), anchor.number("occurrences")
            )
            assertEquals(name, expected, CommentAnchoring.makeAnchor("main.tex", case.string("source"), case.number("start"), case.number("end")))
            for (check in case.getValue("checks").jsonArray.map { it.jsonObject }) {
                val wanted = check.orNull("lost")?.let { Located(null, it) }
                    ?: Located(TextPlace(check.number("start"), check.number("end"), "changed" in check))
                assertEquals("$name: ${check.string("source")}", wanted, CommentAnchoring.locate(expected, check.string("source")))
            }
        }
    }

    fun testLinks() {
        for (case in section("links")) {
            val wanted = case.getValue("links").jsonArray.map { it.jsonObject }.map {
                CommentLink(it.number("start"), it.number("end"), it.string("kind"), it.string("target"), it.getValue("line").jsonPrimitive.intOrNull)
            }
            assertEquals(case.string("name"), wanted, CommentLinks.find(case.string("text")))
        }
    }

    fun testAuthorNames() {
        for (case in cases.getValue("authorNames").jsonArray.map { it.jsonArray }) {
            assertEquals(case[1].jsonPrimitive.content, CommentService.authorName(case[0].jsonPrimitive.content))
        }
    }
}
