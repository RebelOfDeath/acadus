package com.jetbrains.acadus.adapters

import com.intellij.openapi.components.Service
import com.intellij.openapi.diagnostic.thisLogger
import com.intellij.openapi.project.Project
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
