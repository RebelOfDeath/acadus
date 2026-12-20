package com.jetbrains.acadus.model

import kotlinx.serialization.Serializable

/** A library the connected Zotero account can see: the personal library, or one group library. */
data class ZoteroLibrary(
    val id: String,
    val name: String,
    val isGroup: Boolean
) {
    /** Lets a plain [javax.swing.tree.DefaultMutableTreeNode] wrapping this render as just its name. */
    override fun toString(): String = name

    companion object {
        fun personal(): ZoteroLibrary = ZoteroLibrary(id = "0", name = "My Library", isGroup = false)
    }
}

/** One search result item, mapped from the Zotero API's item JSON. */
data class ZoteroItem(
    val key: String,
    val itemType: String,
    val title: String,
    val creatorSummary: String,
    val date: String,
    val doi: String,
    val library: ZoteroLibrary
)

data class ZoteroSearchResult(
    val items: List<ZoteroItem> = emptyList(),
    val error: String? = null
)

data class ZoteroConnectionResult(
    val connected: Boolean,
    val detail: String
)

/** One node in the Zotero collection tree. [parentKey] is null for a top-level collection. */
data class ZoteroCollection(
    val key: String,
    val name: String,
    val parentKey: String?,
    val library: ZoteroLibrary
) {
    /** Lets a plain [javax.swing.tree.DefaultMutableTreeNode] wrapping this render as just its name. */
    override fun toString(): String = name
}

data class ZoteroCollectionItemsResult(
    val items: List<ZoteroItem> = emptyList(),
    val truncated: Boolean = false,
    val error: String? = null
)

/** One `@type{key, ...}` block found in a `.bib` file, kept as an opaque raw block so untouched entries round-trip byte-for-byte. */
data class BibEntry(
    val type: String,
    val citeKey: String,
    val rawText: String
)

/**
 * A Zotero item Acadus has added to the project's `.bib` file. [lastSyncedEntryText] is the raw
 * entry text as of the last clean sync — the fingerprint used to detect that the `.bib` file
 * changed underneath Acadus (hand edits, an Overleaf pull, a teammate's commit). The library
 * fields are a display-only snapshot of where the item came from, taken at add time.
 */
@Serializable
data class TrackedReference(
    val zoteroKey: String,
    val citeKey: String,
    val lastSyncedEntryText: String,
    val libraryId: String = "0",
    val libraryIsGroup: Boolean = false,
    val libraryName: String = "My Library"
)

enum class BibConflictKind { MODIFIED_EXTERNALLY, DELETED_EXTERNALLY }

/**
 * A tracked reference whose `.bib` entry no longer matches what Acadus last wrote.
 * [currentText] is null when the entry was deleted outright; [trackedText] is what Acadus expects.
 */
data class BibConflict(
    val citeKey: String,
    val kind: BibConflictKind,
    val trackedText: String,
    val currentText: String?
)

data class BibSyncOutcome(
    val success: Boolean,
    val message: String,
    val needsConflictResolution: Boolean = false
)
