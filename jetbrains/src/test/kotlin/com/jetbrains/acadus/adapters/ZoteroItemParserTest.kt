package com.jetbrains.acadus.adapters

import com.jetbrains.acadus.model.ZoteroLibrary
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ZoteroItemParserTest {

    private val library = ZoteroLibrary.personal()

    @Test
    fun `parses items using the meta creatorSummary when present`() {
        val body = """
            [
              {
                "key": "ABCD1234",
                "meta": {"creatorSummary": "Smith and Doe"},
                "data": {
                  "itemType": "journalArticle",
                  "title": "A Study of Things",
                  "date": "2020-03-01",
                  "DOI": "10.1000/xyz",
                  "creators": [{"creatorType": "author", "firstName": "Jane", "lastName": "Smith"}]
                }
              }
            ]
        """.trimIndent()

        val items = ZoteroItemParser.parse(body, library)

        assertEquals(1, items.size)
        val item = items[0]
        assertEquals("ABCD1234", item.key)
        assertEquals("journalArticle", item.itemType)
        assertEquals("A Study of Things", item.title)
        assertEquals("Smith and Doe", item.creatorSummary)
        assertEquals("2020-03-01", item.date)
        assertEquals("10.1000/xyz", item.doi)
    }

    @Test
    fun `falls back to summarizing creators when meta creatorSummary is blank`() {
        val body = """
            [
              {
                "key": "EFGH5678",
                "meta": {"creatorSummary": ""},
                "data": {
                  "itemType": "book",
                  "title": "Untitled",
                  "date": "",
                  "creators": [
                    {"creatorType": "author", "firstName": "Jane", "lastName": "Smith"},
                    {"creatorType": "author", "firstName": "John", "lastName": "Doe"}
                  ]
                }
              }
            ]
        """.trimIndent()

        val items = ZoteroItemParser.parse(body, library)

        assertEquals(1, items.size)
        assertEquals("Jane Smith, John Doe", items[0].creatorSummary)
    }

    @Test
    fun `ignores entries with a blank key`() {
        val body = """[{"key": "", "data": {"title": "No key"}}]"""

        val items = ZoteroItemParser.parse(body, library)

        assertTrue(items.isEmpty())
    }

    @Test
    fun `parses an empty result list`() {
        assertTrue(ZoteroItemParser.parse("[]", library).isEmpty())
    }
}
