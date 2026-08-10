package com.jetbrains.acadus.adapters

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.settings.AcadusProjectSettings
import com.jetbrains.acadus.settings.ZoteroLibraryType

class ZoteroAdapterTest : BasePlatformTestCase() {

    private fun newAdapter(statusCode: Int = 200, body: String = "[]"): ZoteroAdapter =
        object : ZoteroAdapter(project) {
            override fun send(url: String): ZoteroHttpResult = ZoteroHttpResult(statusCode, body)
        }

    fun testIsConfiguredWhenLibraryTypeIsUser() {
        assertTrue(newAdapter().isConfigured())
    }

    fun testIsNotConfiguredWhenGroupIdIsBlank() {
        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        ps.zoteroLibraryType = ZoteroLibraryType.GROUP
        ps.zoteroGroupId = ""

        assertFalse(newAdapter().isConfigured())
    }

    fun testTestConnectionSucceedsOnHttp200() {
        val result = newAdapter(statusCode = 200).testConnection()

        assertTrue(result.connected)
    }

    fun testTestConnectionFailsOnNon2xx() {
        val result = newAdapter(statusCode = 404).testConnection()

        assertFalse(result.connected)
        assertTrue(result.detail.contains("404"))
    }

    fun testSearchItemsParsesResponseBody() {
        val body = """[{"key": "K1", "data": {"title": "Found It"}}]"""
        val result = newAdapter(statusCode = 200, body = body).searchItems("found")

        assertNull(result.error)
        assertEquals(1, result.items.size)
        assertEquals("Found It", result.items[0].title)
    }

    fun testSearchItemsReturnsErrorOnNon2xx() {
        val result = newAdapter(statusCode = 500, body = "").searchItems("anything")

        assertTrue(result.items.isEmpty())
        assertNotNull(result.error)
    }

    fun testSearchItemsFailsFastWhenGroupIdMissing() {
        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        ps.zoteroLibraryType = ZoteroLibraryType.GROUP
        ps.zoteroGroupId = ""

        val result = newAdapter().searchItems("query")

        assertNotNull(result.error)
    }

    fun testItemLinkForUserLibrary() {
        assertEquals("zotero://select/library/items/ABCD", newAdapter().itemLink("ABCD"))
    }

    fun testItemLinkForGroupLibrary() {
        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        ps.zoteroLibraryType = ZoteroLibraryType.GROUP
        ps.zoteroGroupId = "42"

        assertEquals("zotero://select/groups/42/items/ABCD", newAdapter().itemLink("ABCD"))
    }
}
