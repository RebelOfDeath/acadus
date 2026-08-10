package com.jetbrains.acadus.adapters

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.settings.AcadusProjectSettings
import com.jetbrains.acadus.settings.ZoteroLibraryType

class ZoteroAdapterTest : BasePlatformTestCase() {

    // BasePlatformTestCase reuses one light project across test methods in this class, so
    // settings a prior test mutated (e.g. switching to a Group library) would otherwise leak in.
    override fun setUp() {
        super.setUp()
        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        ps.zoteroLibraryType = ZoteroLibraryType.USER
        ps.zoteroGroupId = ""
    }

    private fun newAdapter(statusCode: Int = 200, body: String = "[]"): ZoteroAdapter =
        object : ZoteroAdapter(project) {
            override fun send(url: String): ZoteroHttpResult = ZoteroHttpResult(statusCode, body)
        }

    private fun newAdapterWithRouter(router: (String) -> ZoteroHttpResult): ZoteroAdapter =
        object : ZoteroAdapter(project) {
            override fun send(url: String): ZoteroHttpResult = router(url)
        }

    private fun itemsJson(count: Int, offset: Int = 0): String =
        (offset until offset + count).joinToString(",", prefix = "[", postfix = "]") {
            """{"key": "K$it", "data": {"title": "Item $it"}}"""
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

    fun testFetchCollectionsBuildsTreeAcrossLevels() {
        val adapter = newAdapterWithRouter { url ->
            when {
                url.contains("/collections/AAAA/collections") ->
                    ZoteroHttpResult(200, """[{"key": "CCCC", "data": {"name": "Child"}}]""")
                url.contains("/collections/BBBB/collections") -> ZoteroHttpResult(200, "[]")
                url.contains("/collections/CCCC/collections") -> ZoteroHttpResult(200, "[]")
                url.endsWith("/collections?format=json&limit=100") ->
                    ZoteroHttpResult(200, """[{"key": "AAAA", "data": {"name": "Top A"}}, {"key": "BBBB", "data": {"name": "Top B"}}]""")
                else -> ZoteroHttpResult(404, "")
            }
        }

        val collections = adapter.fetchCollections()

        assertEquals(3, collections.size)
        val byKey = collections.associateBy { it.key }
        assertNull(byKey.getValue("AAAA").parentKey)
        assertNull(byKey.getValue("BBBB").parentKey)
        assertEquals("AAAA", byKey.getValue("CCCC").parentKey)
    }

    fun testFetchCollectionsRespectsMaxCollectionsCap() {
        val adapter = newAdapterWithRouter { url ->
            when {
                url.contains("/collections?") -> ZoteroHttpResult(
                    200,
                    """[{"key":"A","data":{"name":"A"}},{"key":"B","data":{"name":"B"}},{"key":"C","data":{"name":"C"}}]"""
                )
                else -> ZoteroHttpResult(200, "[]")
            }
        }

        val collections = adapter.fetchCollections(maxCollections = 2)

        assertEquals(2, collections.size)
    }

    fun testFetchCollectionsReturnsEmptyWhenNotConfigured() {
        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        ps.zoteroLibraryType = ZoteroLibraryType.GROUP
        ps.zoteroGroupId = ""

        assertTrue(newAdapter().fetchCollections().isEmpty())
    }

    fun testFetchCollectionItemsPaginatesAcrossPages() {
        val adapter = newAdapterWithRouter { url ->
            when {
                url.contains("start=0") -> ZoteroHttpResult(200, itemsJson(100, offset = 0))
                url.contains("start=100") -> ZoteroHttpResult(200, itemsJson(1, offset = 100))
                else -> ZoteroHttpResult(404, "")
            }
        }

        val result = adapter.fetchCollectionItems("COLLKEY")

        assertNull(result.error)
        assertEquals(101, result.items.size)
        assertFalse(result.truncated)
    }

    fun testFetchCollectionItemsTruncatesAtMaxItems() {
        val adapter = newAdapterWithRouter { url ->
            if (url.contains("start=0")) ZoteroHttpResult(200, itemsJson(100)) else ZoteroHttpResult(200, "[]")
        }

        val result = adapter.fetchCollectionItems("COLLKEY", maxItems = 5)

        assertEquals(5, result.items.size)
        assertTrue(result.truncated)
    }

    fun testFetchCollectionItemsReturnsErrorOnNon2xx() {
        val adapter = newAdapterWithRouter { ZoteroHttpResult(500, "") }

        val result = adapter.fetchCollectionItems("COLLKEY")

        assertNotNull(result.error)
        assertTrue(result.items.isEmpty())
    }
}
