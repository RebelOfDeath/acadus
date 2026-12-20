package com.jetbrains.acadus.adapters

import com.intellij.openapi.components.Service
import com.intellij.openapi.diagnostic.thisLogger
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.model.ZoteroCollection
import com.jetbrains.acadus.model.ZoteroCollectionItemsResult
import com.jetbrains.acadus.model.ZoteroConnectionResult
import com.jetbrains.acadus.model.ZoteroItem
import com.jetbrains.acadus.model.ZoteroLibrary
import com.jetbrains.acadus.model.ZoteroSearchResult
import com.jetbrains.acadus.settings.AcadusProjectSettings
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
 *
 * Every read is scoped to an explicit [ZoteroLibrary] rather than one library configured up
 * front — a Zotero account routinely has its personal library plus several group libraries, all
 * of which should be reachable in the same session, the way the desktop client's own sidebar
 * shows them side by side.
 */
@Service(Service.Level.PROJECT)
open class ZoteroAdapter(private val project: Project) {

    private val client: HttpClient by lazy {
        HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5))
            .build()
    }

    private fun state() = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state

    private fun libraryPath(library: ZoteroLibrary): String =
        if (library.isGroup) "/groups/${library.id}" else "/users/${library.id}"

    private fun apiBaseUrl(): String = state().zoteroLocalApiBaseUrl.trim().trimEnd('/')

    fun isConfigured(): Boolean = state().zoteroLocalApiBaseUrl.isNotBlank()

    /**
     * The personal library plus every group library the connected account belongs to: discovered
     * via the API's own `/users/0/groups` (best-effort — an older Zotero version or a library that
     * hasn't synced any groups yet just yields none), merged with any group ids the user added
     * manually in Settings as a fallback for when discovery doesn't find one.
     */
    fun fetchLibraries(): List<ZoteroLibrary> {
        val personal = ZoteroLibrary.personal()
        if (!isConfigured()) return listOf(personal)

        val discovered = runCatching {
            val response = send("${apiBaseUrl()}/api/users/0/groups?format=json")
            if (response.statusCode in 200..299) ZoteroGroupParser.parseList(response.body) else emptyList()
        }.getOrElse {
            thisLogger().info("Zotero group discovery failed", it)
            emptyList()
        }

        val manualIds = state().zoteroAdditionalGroupIds.split(",")
            .map { it.trim() }
            .filter { it.isNotEmpty() && it !in discovered.map { d -> d.first } }

        val manual = manualIds.mapNotNull { id ->
            runCatching {
                val response = send("${apiBaseUrl()}/api/groups/$id?format=json")
                if (response.statusCode in 200..299) ZoteroGroupParser.parseSingle(response.body) else null
            }.getOrNull() ?: (id to "Group $id")
        }

        val groups = (discovered + manual).map { (id, name) -> ZoteroLibrary(id, name.ifBlank { "Group $id" }, isGroup = true) }
        return listOf(personal) + groups
    }

    fun testConnection(library: ZoteroLibrary = ZoteroLibrary.personal()): ZoteroConnectionResult {
        if (!isConfigured()) {
            return ZoteroConnectionResult(false, "Set a local API base URL in Settings > Tools > Acadus > Zotero Library first.")
        }
        val url = "${apiBaseUrl()}/api${libraryPath(library)}/items?limit=1&format=json"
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

    fun searchItems(library: ZoteroLibrary, query: String, limit: Int = 25): ZoteroSearchResult {
        if (!isConfigured()) return ZoteroSearchResult(error = "Zotero is not configured.")
        val encodedQuery = URLEncoder.encode(query, Charsets.UTF_8)
        val url = "${apiBaseUrl()}/api${libraryPath(library)}/items?q=$encodedQuery&qmode=titleCreatorYear&limit=$limit&format=json"
        return try {
            val response = send(url)
            if (response.statusCode !in 200..299) {
                return ZoteroSearchResult(error = "Zotero responded with HTTP ${response.statusCode}.")
            }
            ZoteroSearchResult(items = ZoteroItemParser.parse(response.body, library))
        } catch (e: Exception) {
            thisLogger().warn("Zotero library search failed", e)
            ZoteroSearchResult(error = "Search failed: ${e.message}")
        }
    }

    /** Fetches the BibTeX export Zotero itself generates for [itemKey] in [library], or null on any failure. */
    fun fetchBibTex(library: ZoteroLibrary, itemKey: String): String? {
        if (!isConfigured()) return null
        val url = "${apiBaseUrl()}/api${libraryPath(library)}/items/$itemKey?format=bibtex"
        return try {
            val response = send(url)
            if (response.statusCode in 200..299 && response.body.isNotBlank()) response.body else null
        } catch (e: Exception) {
            thisLogger().warn("Zotero BibTeX export failed for item $itemKey", e)
            null
        }
    }

    /**
     * Fetches [library]'s whole collection tree (all levels), breadth-first, capped at
     * [maxCollections] to bound worst-case cost against very large libraries. Each node's
     * `parentKey` is the collection it was fetched under, so callers don't need to parse the
     * API's `parentCollection` field (which is either a key string or the literal `false` for
     * top-level collections).
     */
    fun fetchCollections(library: ZoteroLibrary, maxCollections: Int = 500): List<ZoteroCollection> {
        if (!isConfigured()) return emptyList()
        val result = mutableListOf<ZoteroCollection>()
        val queue = ArrayDeque<String?>()
        queue.add(null)
        while (queue.isNotEmpty() && result.size < maxCollections) {
            val parent = queue.removeFirst()
            val path = if (parent == null) "/collections" else "/collections/$parent/collections"
            val url = "${apiBaseUrl()}/api${libraryPath(library)}$path?format=json&limit=100"
            val response = try {
                send(url)
            } catch (e: Exception) {
                thisLogger().warn("Zotero collection fetch failed", e)
                break
            }
            if (response.statusCode !in 200..299) break

            for ((key, name) in ZoteroCollectionParser.parse(response.body)) {
                if (result.size >= maxCollections) break
                result.add(ZoteroCollection(key, name, parent, library))
                queue.add(key)
            }
        }
        return result
    }

    /** Fetches every top-level item directly in [collectionKey] of [library] (excludes child notes/attachments), paginated up to [maxItems]. */
    fun fetchCollectionItems(library: ZoteroLibrary, collectionKey: String, maxItems: Int = 500): ZoteroCollectionItemsResult {
        if (!isConfigured()) return ZoteroCollectionItemsResult(error = "Zotero is not configured.")
        val items = mutableListOf<ZoteroItem>()
        val pageSize = 100
        var start = 0
        while (items.size < maxItems) {
            val url = "${apiBaseUrl()}/api${libraryPath(library)}/collections/$collectionKey/items/top" +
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
            val page = ZoteroItemParser.parse(response.body, library)
            if (page.isEmpty()) break
            items.addAll(page)
            if (page.size < pageSize) break
            start += pageSize
        }
        return ZoteroCollectionItemsResult(items = items.take(maxItems), truncated = items.size > maxItems)
    }

    /** Deep link back into the Zotero desktop client for a given item key. */
    fun itemLink(library: ZoteroLibrary, key: String): String =
        if (library.isGroup) "zotero://select/groups/${library.id}/items/$key" else "zotero://select/library/items/$key"

    protected open fun send(url: String): ZoteroHttpResult {
        val request = HttpRequest.newBuilder(URI(url))
            .GET()
            .timeout(Duration.ofSeconds(10))
            .build()
        val response = client.send(request, HttpResponse.BodyHandlers.ofString())
        return ZoteroHttpResult(response.statusCode(), response.body())
    }
}
