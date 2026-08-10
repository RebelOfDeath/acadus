package com.jetbrains.acadus.model

/** One search result item, mapped from the Zotero API's item JSON. */
data class ZoteroItem(
    val key: String,
    val itemType: String,
    val title: String,
    val creatorSummary: String,
    val date: String,
    val doi: String
)

data class ZoteroSearchResult(
    val items: List<ZoteroItem> = emptyList(),
    val error: String? = null
)

data class ZoteroConnectionResult(
    val connected: Boolean,
    val detail: String
)
