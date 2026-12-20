package com.jetbrains.acadus.adapters

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
private data class ZoteroApiGroupEntry(
    val id: Long = 0,
    val data: ZoteroApiGroupData = ZoteroApiGroupData()
)

@Serializable
private data class ZoteroApiGroupData(val name: String = "")

/** Pure mapping from the Zotero API's group JSON (list or single) to (id, name) pairs. */
object ZoteroGroupParser {

    private val json = Json { ignoreUnknownKeys = true }

    fun parseList(body: String): List<Pair<String, String>> =
        json.decodeFromString<List<ZoteroApiGroupEntry>>(body)
            .filter { it.id != 0L }
            .map { it.id.toString() to it.data.name }

    fun parseSingle(body: String): Pair<String, String>? {
        val entry = runCatching { json.decodeFromString<ZoteroApiGroupEntry>(body) }.getOrNull() ?: return null
        if (entry.id == 0L) return null
        return entry.id.toString() to entry.data.name
    }
}
