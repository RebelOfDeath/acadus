package com.jetbrains.acadus.adapters

import com.intellij.openapi.components.Service
import com.intellij.openapi.diagnostic.thisLogger
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.model.ZoteroCollection
import com.jetbrains.acadus.model.ZoteroCollectionItemsResult
import com.jetbrains.acadus.model.ZoteroConnectionResult
import com.jetbrains.acadus.model.ZoteroSearchResult
import com.jetbrains.acadus.settings.AcadusProjectSettings
import com.jetbrains.acadus.settings.ZoteroLibraryType
import java.net.URI
import java.net.URLEncoder
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration

/** Minimal HTTP result shape — keeps the overridable seam below trivial to fake in tests. */
data class ZoteroHttpResult(val statusCode: Int, val body: String)

/**
 * Connects to Zotero's local HTTP API (M03.01) — the desktop client exposes a read API on
 * 127.0.0.1 with no key required once "Allow other applications on this computer to communicate
 * with Zotero" is enabled in Zotero's Advanced settings. Web API sync and write-back are later
 * increments; group libraries are read-only for now.
 */
@Service(Service.Level.PROJECT)
open class ZoteroAdapter(private val project: Project) {

    private val client: HttpClient by lazy {
        HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5))
            .build()
    }

    private fun state() = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state

    private fun libraryPath(): String {
        val state = state()
        return when (state.zoteroLibraryType) {
            ZoteroLibraryType.USER -> "/users/0"
            ZoteroLibraryType.GROUP -> "/groups/${state.zoteroGroupId.trim()}"
        }
    }

    private fun apiBaseUrl(): String = state().zoteroLocalApiBaseUrl.trim().trimEnd('/')

    fun isConfigured(): Boolean {
        val state = state()
        if (state.zoteroLocalApiBaseUrl.isBlank()) return false
        return state.zoteroLibraryType != ZoteroLibraryType.GROUP || state.zoteroGroupId.isNotBlank()
    }

    fun testConnection(): ZoteroConnectionResult {
        if (!isConfigured()) {
            return ZoteroConnectionResult(false, "Group library id is required when Library type is Group.")
        }
        val url = "${apiBaseUrl()}/api${libraryPath()}/items?limit=1&format=json"
        return try {
            val response = send(url)
            if (response.statusCode in 200..299) {
                ZoteroConnectionResult(true, "Connected to Zotero (HTTP ${response.statusCode}).")
            } else {
                ZoteroConnectionResult(false, "Zotero responded with HTTP ${response.statusCode}.")
            }
        } catch (e: Exception) {
            thisLogger().info("Zotero local API connection check failed", e)
            ZoteroConnectionResult(
                false,
                "Could not reach Zotero at ${apiBaseUrl()}. Make sure Zotero is running and " +
                    "\"Allow other applications\" is enabled in Zotero's Settings > Advanced."
            )
        }
    }

    fun searchItems(query: String, limit: Int = 25): ZoteroSearchResult {
        if (!isConfigured()) {
            return ZoteroSearchResult(error = "Group library id is required when Library type is Group.")
        }
        val encodedQuery = URLEncoder.encode(query, Charsets.UTF_8)
        val url = "${apiBaseUrl()}/api${libraryPath()}/items?q=$encodedQuery&qmode=titleCreatorYear&limit=$limit&format=json"
        return try {
            val response = send(url)
            if (response.statusCode !in 200..299) {
                return ZoteroSearchResult(error = "Zotero responded with HTTP ${response.statusCode}.")
            }
            ZoteroSearchResult(items = ZoteroItemParser.parse(response.body))
        } catch (e: Exception) {
            thisLogger().warn("Zotero library search failed", e)
            ZoteroSearchResult(error = "Search failed: ${e.message}")
        }
    }

    /** Fetches the BibTeX export Zotero itself generates for [itemKey], or null on any failure. */
    fun fetchBibTex(itemKey: String): String? {
        if (!isConfigured()) return null
        val url = "${apiBaseUrl()}/api${libraryPath()}/items/$itemKey?format=bibtex"
        return try {
            val response = send(url)
            if (response.statusCode in 200..299 && response.body.isNotBlank()) response.body else null
        } catch (e: Exception) {
            thisLogger().warn("Zotero BibTeX export failed for item $itemKey", e)
            null
        }
    }

    /**
     * Fetches the whole collection tree (all levels), breadth-first, capped at [maxCollections] to
     * bound worst-case cost against very large libraries. Each node's `parentKey` is the collection
     * it was fetched under, so callers don't need to parse the API's `parentCollection` field
     * (which is either a key string or the literal `false` for top-level collections).
     */
    fun fetchCollections(maxCollections: Int = 500): List<ZoteroCollection> {
        if (!isConfigured()) return emptyList()
        val result = mutableListOf<ZoteroCollection>()
        val queue = ArrayDeque<String?>()
        queue.add(null)
        while (queue.isNotEmpty() && result.size < maxCollections) {
            val parent = queue.removeFirst()
            val path = if (parent == null) "/collections" else "/collections/$parent/collections"
            val url = "${apiBaseUrl()}/api${libraryPath()}$path?format=json&limit=100"
            val response = try {
                send(url)
            } catch (e: Exception) {
                thisLogger().warn("Zotero collection fetch failed", e)
                break
            }
            if (response.statusCode !in 200..299) break

            for ((key, name) in ZoteroCollectionParser.parse(response.body)) {
                if (result.size >= maxCollections) break
                result.add(ZoteroCollection(key, name, parent))
                queue.add(key)
            }
        }
        return result
    }

    /** Fetches every top-level item directly in [collectionKey] (excludes child notes/attachments), paginated up to [maxItems]. */
    fun fetchCollectionItems(collectionKey: String, maxItems: Int = 500): ZoteroCollectionItemsResult {
        if (!isConfigured()) {
            return ZoteroCollectionItemsResult(error = "Group library id is required when Library type is Group.")
        }
        val items = mutableListOf<com.jetbrains.acadus.model.ZoteroItem>()
        val pageSize = 100
        var start = 0
        while (items.size < maxItems) {
            val url = "${apiBaseUrl()}/api${libraryPath()}/collections/$collectionKey/items/top" +
                "?format=json&limit=$pageSize&start=$start"
            val response = try {
                send(url)
            } catch (e: Exception) {
                thisLogger().warn("Zotero collection item fetch failed", e)
                return ZoteroCollectionItemsResult(items = items, error = "Fetch failed: ${e.message}")
            }
            if (response.statusCode !in 200..299) {
                return ZoteroCollectionItemsResult(items = items, error = "Zotero responded with HTTP ${response.statusCode}.")
            }
            val page = ZoteroItemParser.parse(response.body)
            if (page.isEmpty()) break
            items.addAll(page)
            if (page.size < pageSize) break
            start += pageSize
        }
        return ZoteroCollectionItemsResult(items = items.take(maxItems), truncated = items.size > maxItems)
    }

    /** Deep link back into the Zotero desktop client for a given item key. */
    fun itemLink(key: String): String {
        val state = state()
        return when (state.zoteroLibraryType) {
            ZoteroLibraryType.USER -> "zotero://select/library/items/$key"
            ZoteroLibraryType.GROUP -> "zotero://select/groups/${state.zoteroGroupId.trim()}/items/$key"
        }
    }

    protected open fun send(url: String): ZoteroHttpResult {
        val request = HttpRequest.newBuilder(URI(url))
            .GET()
            .timeout(Duration.ofSeconds(10))
            .build()
        val response = client.send(request, HttpResponse.BodyHandlers.ofString())
        return ZoteroHttpResult(response.statusCode(), response.body())
    }
}
