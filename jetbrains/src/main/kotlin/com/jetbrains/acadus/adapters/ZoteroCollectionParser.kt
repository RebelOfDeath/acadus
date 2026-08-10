package com.jetbrains.acadus.adapters

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
private data class ZoteroApiCollectionEntry(
    val key: String = "",
    val data: ZoteroApiCollectionData = ZoteroApiCollectionData()
)

@Serializable
private data class ZoteroApiCollectionData(val name: String = "")

/** Pure mapping from the Zotero API's collection-list JSON to (key, name) pairs. */
object ZoteroCollectionParser {

    private val json = Json { ignoreUnknownKeys = true }

    fun parse(body: String): List<Pair<String, String>> =
        json.decodeFromString<List<ZoteroApiCollectionEntry>>(body)
            .filter { it.key.isNotBlank() }
            .map { it.key to it.data.name }
}
