package com.jetbrains.acadus.adapters

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ZoteroCollectionParserTest {

    @Test
    fun `parses key and name pairs`() {
        val body = """
            [
              {"key": "AAAA", "data": {"name": "Machine Learning", "parentCollection": false}},
              {"key": "BBBB", "data": {"name": "Reinforcement Learning", "parentCollection": "AAAA"}}
            ]
        """.trimIndent()

        val collections = ZoteroCollectionParser.parse(body)

        assertEquals(listOf("AAAA" to "Machine Learning", "BBBB" to "Reinforcement Learning"), collections)
    }

    @Test
    fun `ignores entries with a blank key`() {
        val body = """[{"key": "", "data": {"name": "No key"}}]"""

        assertTrue(ZoteroCollectionParser.parse(body).isEmpty())
    }

    @Test
    fun `parses an empty result list`() {
        assertTrue(ZoteroCollectionParser.parse("[]").isEmpty())
    }
}
