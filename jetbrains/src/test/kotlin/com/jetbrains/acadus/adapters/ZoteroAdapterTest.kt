package com.jetbrains.acadus.adapters

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.model.ZoteroLibrary
import com.jetbrains.acadus.settings.AcadusProjectSettings

class ZoteroAdapterTest : BasePlatformTestCase() {

    private val personal = ZoteroLibrary.personal()
    private val group42 = ZoteroLibrary("42", "Some Group", isGroup = true)

    // BasePlatformTestCase reuses one light project across test methods in this class, so a
    // setting a prior test mutated (e.g. the additional-group-ids fallback, or the base URL) would
    // otherwise leak into later tests depending on run order.
    override fun setUp() {
        super.setUp()
        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        ps.zoteroLocalApiBaseUrl = "http://127.0.0.1:23119"
        ps.zoteroAdditionalGroupIds = ""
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

    fun testIsConfiguredWhenBaseUrlIsSet() {
        assertTrue(newAdapter().isConfigured())
    }

    fun testIsNotConfiguredWhenBaseUrlIsBlank() {
        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        ps.zoteroLocalApiBaseUrl = ""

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

    fun testSearchItemsParsesResponseBodyAndStampsTheRequestedLibrary() {
        val body = """[{"key": "K1", "data": {"title": "Found It"}}]"""
        val result = newAdapter(statusCode = 200, body = body).searchItems(group42, "found")

        assertNull(result.error)
        assertEquals(1, result.items.size)
        assertEquals("Found It", result.items[0].title)
        assertEquals(group42, result.items[0].library)
    }

    fun testSearchItemsReturnsErrorOnNon2xx() {
        val result = newAdapter(statusCode = 500, body = "").searchItems(personal, "anything")

        assertTrue(result.items.isEmpty())
        assertNotNull(result.error)
    }

    fun testItemLinkForPersonalLibrary() {
        assertEquals("zotero://select/library/items/ABCD", newAdapter().itemLink(personal, "ABCD"))
    }

    fun testItemLinkForGroupLibrary() {
        assertEquals("zotero://select/groups/42/items/ABCD", newAdapter().itemLink(group42, "ABCD"))
    }

    fun testFetchLibrariesAlwaysIncludesPersonalFirst() {
        val adapter = newAdapterWithRouter { ZoteroHttpResult(200, "[]") }

        val libraries = adapter.fetchLibraries()

        assertEquals(1, libraries.size)
        assertEquals(personal, libraries[0])
    }

    fun testFetchLibrariesDiscoversGroupsFromTheGroupsEndpoint() {
        val adapter = newAdapterWithRouter { url ->
            if (url.contains("/users/0/groups")) {
                ZoteroHttpResult(200, """[{"id": 42, "data": {"name": "Some Group"}}]""")
            } else {
                ZoteroHttpResult(200, "[]")
            }
        }

        val libraries = adapter.fetchLibraries()

        assertEquals(listOf(personal, group42), libraries)
    }

    fun testFetchLibrariesMergesManuallyConfiguredGroupIdsNotAlreadyDiscovered() {
        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        ps.zoteroAdditionalGroupIds = "99"
        val adapter = newAdapterWithRouter { url ->
            when {
                url.contains("/users/0/groups") -> ZoteroHttpResult(200, "[]")
                url.contains("/groups/99") -> ZoteroHttpResult(200, """{"id": 99, "data": {"name": "Manual Group"}}""")
                else -> ZoteroHttpResult(404, "")
            }
        }

        val libraries = adapter.fetchLibraries()

        assertEquals(listOf(personal, ZoteroLibrary("99", "Manual Group", isGroup = true)), libraries)
    }

    fun testFetchLibrariesDegradesToPersonalOnlyWhenGroupDiscoveryFails() {
        val adapter = newAdapterWithRouter { ZoteroHttpResult(500, "") }

        assertEquals(listOf(personal), adapter.fetchLibraries())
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

        val collections = adapter.fetchCollections(personal)

        assertEquals(3, collections.size)
        val byKey = collections.associateBy { it.key }
        assertNull(byKey.getValue("AAAA").parentKey)
        assertNull(byKey.getValue("BBBB").parentKey)
        assertEquals("AAAA", byKey.getValue("CCCC").parentKey)
        assertTrue(collections.all { it.library == personal })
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

        val collections = adapter.fetchCollections(personal, maxCollections = 2)

        assertEquals(2, collections.size)
    }

    fun testFetchCollectionsReturnsEmptyWhenNotConfigured() {
        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        ps.zoteroLocalApiBaseUrl = ""

        assertTrue(newAdapter().fetchCollections(personal).isEmpty())
    }

    fun testFetchCollectionsWorksForAGroupLibrary() {
        val adapter = newAdapterWithRouter { url ->
            if (url.contains("/groups/42/collections?")) {
                ZoteroHttpResult(200, """[{"key": "GG1", "data": {"name": "Group Folder"}}]""")
            } else {
                ZoteroHttpResult(200, "[]")
            }
        }

        val collections = adapter.fetchCollections(group42)

        assertEquals(1, collections.size)
        assertEquals(group42, collections[0].library)
    }

    fun testFetchCollectionItemsPaginatesAcrossPages() {
        val adapter = newAdapterWithRouter { url ->
            when {
                url.contains("start=0") -> ZoteroHttpResult(200, itemsJson(100, offset = 0))
                url.contains("start=100") -> ZoteroHttpResult(200, itemsJson(1, offset = 100))
                else -> ZoteroHttpResult(404, "")
            }
        }

        val result = adapter.fetchCollectionItems(personal, "COLLKEY")

        assertNull(result.error)
        assertEquals(101, result.items.size)
        assertFalse(result.truncated)
    }

    fun testFetchCollectionItemsTruncatesAtMaxItems() {
        val adapter = newAdapterWithRouter { url ->
            if (url.contains("start=0")) ZoteroHttpResult(200, itemsJson(100)) else ZoteroHttpResult(200, "[]")
        }

        val result = adapter.fetchCollectionItems(personal, "COLLKEY", maxItems = 5)

        assertEquals(5, result.items.size)
        assertTrue(result.truncated)
    }

    fun testFetchCollectionItemsReturnsErrorOnNon2xx() {
        val adapter = newAdapterWithRouter { ZoteroHttpResult(500, "") }

        val result = adapter.fetchCollectionItems(personal, "COLLKEY")

        assertNotNull(result.error)
        assertTrue(result.items.isEmpty())
    }
}
