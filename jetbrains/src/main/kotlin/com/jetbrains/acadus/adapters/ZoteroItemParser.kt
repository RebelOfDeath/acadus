package com.jetbrains.acadus.adapters

import com.jetbrains.acadus.model.ZoteroItem
import com.jetbrains.acadus.model.ZoteroLibrary
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Serializable
private data class ZoteroApiEntry(
    val key: String = "",
    val meta: ZoteroApiMeta = ZoteroApiMeta(),
    val data: ZoteroApiItemData = ZoteroApiItemData()
)

@Serializable
private data class ZoteroApiMeta(val creatorSummary: String = "")

@Serializable
private data class ZoteroApiItemData(
    val itemType: String = "",
    val title: String = "",
    val date: String = "",
    @SerialName("DOI") val doi: String = "",
    val creators: List<ZoteroApiCreator> = emptyList()
)

@Serializable
private data class ZoteroApiCreator(
    val firstName: String = "",
    val lastName: String = "",
    val name: String = ""
)

/** Pure mapping from the Zotero API's item-list JSON to [ZoteroItem], kept separate from HTTP for testability. */
object ZoteroItemParser {

    private val json = Json { ignoreUnknownKeys = true }

    fun parse(body: String, library: ZoteroLibrary): List<ZoteroItem> {
        val entries = json.decodeFromString<List<ZoteroApiEntry>>(body)
        return entries
            .filter { it.key.isNotBlank() }
            .map {
                ZoteroItem(
                    key = it.key,
                    itemType = it.data.itemType,
                    title = it.data.title,
                    creatorSummary = it.meta.creatorSummary.ifBlank { summarizeCreators(it.data.creators) },
                    date = it.data.date,
                    doi = it.data.doi,
                    library = library
                )
            }
    }

    private fun summarizeCreators(creators: List<ZoteroApiCreator>): String =
        creators.joinToString(", ") { creator ->
            creator.name.ifBlank { "${creator.firstName} ${creator.lastName}".trim() }
        }
}
