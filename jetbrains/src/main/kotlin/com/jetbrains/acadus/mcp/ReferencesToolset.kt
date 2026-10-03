package com.jetbrains.acadus.mcp

import com.intellij.mcpserver.McpToolset
import com.intellij.mcpserver.annotations.McpDescription
import com.intellij.mcpserver.annotations.McpTool
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.actions.CheckCitationsAction
import com.jetbrains.acadus.adapters.ArsAdapter
import com.jetbrains.acadus.adapters.BibSyncService
import com.jetbrains.acadus.adapters.ZoteroAdapter
import com.jetbrains.acadus.model.BibConflictKind
import com.jetbrains.acadus.model.ZoteroItem
import com.jetbrains.acadus.model.ZoteroLibrary
import kotlinx.serialization.Serializable

@Serializable
data class ZoteroLibraryInfo(val id: String, val name: String, val isGroup: Boolean)

@Serializable
data class ZoteroLibraries(val libraries: List<ZoteroLibraryInfo>)

@Serializable
data class ZoteroItemInfo(
    val key: String,
    val itemType: String,
    val title: String,
    val creators: String,
    val date: String,
    val doi: String,
    val libraryId: String,
    val link: String
)

@Serializable
data class ZoteroItems(val items: List<ZoteroItemInfo>, val truncated: Boolean = false)

@Serializable
data class ZoteroCollectionInfo(val key: String, val name: String, val parentKey: String?)

@Serializable
data class ZoteroCollections(val libraryId: String, val collections: List<ZoteroCollectionInfo>)

@Serializable
data class ReferenceOutcome(val subject: String, val success: Boolean, val message: String, val needsConflictResolution: Boolean = false)

@Serializable
data class ReferenceOutcomes(val outcomes: List<ReferenceOutcome>, val bibliographyDeclared: Boolean)

@Serializable
data class TrackedReferenceInfo(val citeKey: String, val zoteroKey: String, val library: String)

@Serializable
data class BibConflictInfo(val citeKey: String, val kind: String, val trackedText: String, val currentText: String?)

@Serializable
data class BibliographyReport(
    val bibliographyFiles: List<String>,
    val bibliographyDeclared: Boolean,
    val tracked: List<TrackedReferenceInfo>,
    val conflicts: List<BibConflictInfo>
)

@Serializable
data class BibResolution(
    val citeKey: String,
    /** keep_current, restore_tracked, remove, or custom (with content). */
    val action: String,
    val content: String? = null
)

@Serializable
data class UnresolvedCitationInfo(val key: String, val reason: String)

@Serializable
data class CitationCheckReport(
    val completed: Boolean,
    val checked: Int,
    val unresolved: List<UnresolvedCitationInfo>,
    val warnings: List<String>,
    val summary: String
)

/** Zotero browsing, the tracked `.bib` file, and the ARS citation check, as in the Zotero tab. */
internal class ReferencesOps(private val project: Project) {

    private val zotero get() = project.service<ZoteroAdapter>()
    private val bib get() = project.service<BibSyncService>()

    fun libraries(): ZoteroLibraries =
        ZoteroLibraries(zotero.fetchLibraries().map { ZoteroLibraryInfo(it.id, it.name, it.isGroup) })

    fun search(query: String, libraryId: String, limit: Int): ZoteroItems {
        val library = library(libraryId)
        val result = zotero.searchItems(library, query, limit.coerceIn(1, 100))
        result.error?.let { toolError("Zotero search failed: $it") }
        return ZoteroItems(result.items.map { info(it) })
    }

    fun collections(libraryId: String): ZoteroCollections {
        val library = library(libraryId)
        return ZoteroCollections(library.id, zotero.fetchCollections(library).map { ZoteroCollectionInfo(it.key, it.name, it.parentKey) })
    }

    fun collectionItems(libraryId: String, collectionKey: String): ZoteroItems {
        val result = zotero.fetchCollectionItems(library(libraryId), collectionKey)
        result.error?.let { toolError("Could not list collection '$collectionKey': $it") }
        return ZoteroItems(result.items.map { info(it) }, result.truncated)
    }

    fun addReferences(itemKeys: List<String>, libraryId: String): ReferenceOutcomes {
        if (itemKeys.isEmpty()) toolError("Pass at least one Zotero item key.")
        val library = library(libraryId)
        // Adding only needs the key and library; the title is only used in outcome messages.
        val items = itemKeys.map { ZoteroItem(it, "", it, "", "", "", library) }
        val outcomes = bib.addReferences(items).zip(itemKeys) { outcome, key ->
            ReferenceOutcome(key, outcome.success, outcome.message, outcome.needsConflictResolution)
        }
        return ReferenceOutcomes(outcomes, bib.isBibliographyDeclared())
    }

    fun removeReference(citeKey: String, force: Boolean): ReferenceOutcomes {
        val outcome = bib.removeReference(citeKey, force)
        return ReferenceOutcomes(
            listOf(ReferenceOutcome(citeKey, outcome.success, outcome.message, outcome.needsConflictResolution)),
            bib.isBibliographyDeclared()
        )
    }

    fun bibliography(): BibliographyReport = BibliographyReport(
        bibliographyFiles = bib.bibliographyFiles().map { project.relativize(it) },
        bibliographyDeclared = bib.isBibliographyDeclared(),
        tracked = bib.trackedReferences().map { TrackedReferenceInfo(it.citeKey, it.zoteroKey, it.libraryName) },
        conflicts = bib.detectConflicts().map {
            BibConflictInfo(it.citeKey, if (it.kind == BibConflictKind.DELETED_EXTERNALLY) "deleted_externally" else "modified_externally", it.trackedText, it.currentText)
        }
    )

    fun resolveConflicts(resolutions: List<BibResolution>): BibliographyReport {
        val conflicts = bib.detectConflicts().associateBy { it.citeKey }
        val results = LinkedHashMap<String, String?>()
        for (resolution in resolutions) {
            val conflict = conflicts[resolution.citeKey]
                ?: toolError("'${resolution.citeKey}' has no conflict; acadus_bib_status lists the current ones.")
            results[resolution.citeKey] = when (resolution.action.lowercase()) {
                // Keeping an external deletion means untracking the entry.
                "keep_current" -> conflict.currentText
                "restore_tracked" -> conflict.trackedText
                "remove" -> null
                "custom" -> resolution.content ?: toolError("Resolution 'custom' for '${resolution.citeKey}' needs content.")
                else -> toolError("Unknown action '${resolution.action}'. Use keep_current, restore_tracked, remove or custom.")
            }
        }
        bib.applyConflictResolutions(results)
        return bibliography()
    }

    fun checkCitations(indicator: ProgressIndicator): CitationCheckReport {
        val ars = project.service<ArsAdapter>()
        if (!ars.isConfigured()) toolError("The citation check is not configured: set arsMode (and its path) with acadus_update_setting.")
        val report = ars.checkProjectCitations(indicator)
        return CitationCheckReport(
            completed = report.failure == null,
            checked = report.checked,
            unresolved = report.unresolvedDetails.map { UnresolvedCitationInfo(it.key, it.reason) }
                .ifEmpty { report.unresolved.map { UnresolvedCitationInfo(it, "") } },
            warnings = report.warnings,
            summary = CheckCitationsAction.summarize(report)
        )
    }

    private fun library(libraryId: String): ZoteroLibrary {
        if (libraryId.isBlank() || libraryId == "0") return ZoteroLibrary.personal()
        return zotero.fetchLibraries().firstOrNull { it.id == libraryId }
            ?: ZoteroLibrary(libraryId, "Group $libraryId", isGroup = true)
    }

    private fun info(item: ZoteroItem) = ZoteroItemInfo(
        item.key, item.itemType, item.title, item.creatorSummary, item.date, item.doi, item.library.id, zotero.itemLink(item.library, item.key)
    )
}

class AcadusReferencesToolset : McpToolset {

    @McpTool(name = "acadus_zotero_list_libraries")
    @McpDescription("Lists the Zotero libraries reachable through the Zotero desktop app's local API: the personal library (id 0) and group libraries.")
    suspend fun listLibraries(): ZoteroLibraries = acadusCall { ReferencesOps(it).libraries() }

    @McpTool(name = "acadus_zotero_search")
    @McpDescription("Searches a Zotero library by title, creator and year.")
    suspend fun search(
        @McpDescription("Search text.") query: String,
        @McpDescription("Library id; 0 is the personal library.") libraryId: String = "0",
        @McpDescription("Maximum results, 1 to 100.") limit: Int = 25
    ): ZoteroItems = acadusCall { ReferencesOps(it).search(query, libraryId, limit) }

    @McpTool(name = "acadus_zotero_list_collections")
    @McpDescription("Lists the collection tree of a Zotero library (parentKey links children to parents).")
    suspend fun listCollections(
        @McpDescription("Library id; 0 is the personal library.") libraryId: String = "0"
    ): ZoteroCollections = acadusCall { ReferencesOps(it).collections(libraryId) }

    @McpTool(name = "acadus_zotero_collection_items")
    @McpDescription("Lists the top-level items of a Zotero collection.")
    suspend fun collectionItems(
        @McpDescription("Collection key from acadus_zotero_list_collections.") collectionKey: String,
        @McpDescription("Library id; 0 is the personal library.") libraryId: String = "0"
    ): ZoteroItems = acadusCall { ReferencesOps(it).collectionItems(libraryId, collectionKey) }

    @McpTool(name = "acadus_bib_add_references")
    @McpDescription(
        "Adds Zotero items to the manuscript's .bib file as BibTeX exported from Zotero, and tracks them " +
        "so later edits to those entries are detected. Refuses cite-key collisions with untracked entries. " +
        "Reports whether the manuscript declares that .bib file at all."
    )
    suspend fun addReferences(
        @McpDescription("Zotero item keys.") itemKeys: List<String>,
        @McpDescription("Library the items belong to; 0 is the personal library.") libraryId: String = "0"
    ): ReferenceOutcomes = acadusCall { ReferencesOps(it).addReferences(itemKeys, libraryId) }

    @McpTool(name = "acadus_bib_remove_reference")
    @McpDescription(
        "Removes a tracked reference from the .bib file and stops tracking it. Refuses when the entry was " +
        "edited outside Acadus, unless force is true."
    )
    suspend fun removeReference(
        @McpDescription("Cite key of the entry.") citeKey: String,
        @McpDescription("Remove even if the entry was edited outside Acadus.") force: Boolean = false
    ): ReferenceOutcomes = acadusCall { ReferencesOps(it).removeReference(citeKey, force) }

    @McpTool(name = "acadus_bib_status")
    @McpDescription(
        "Shows the bibliography files the manuscript uses, the references Acadus tracks, and tracked " +
        "entries that were edited or deleted outside Acadus since they were added."
    )
    suspend fun bibStatus(): BibliographyReport = acadusCall { ReferencesOps(it).bibliography() }

    @McpTool(name = "acadus_bib_resolve_conflicts")
    @McpDescription(
        "Resolves tracked .bib entries that changed outside Acadus: keep_current accepts the outside edit " +
        "(or deletion), restore_tracked puts back the entry as Acadus added it, remove deletes and untracks " +
        "it, custom writes the given entry text."
    )
    suspend fun resolveBibConflicts(
        @McpDescription("One resolution per conflicting cite key.") resolutions: List<BibResolution>
    ): BibliographyReport = acadusCall { ReferencesOps(it).resolveConflicts(resolutions) }

    @McpTool(name = "acadus_check_citations")
    @McpDescription(
        "Runs the ARS citation check over the manuscript's bibliography and lists citations it could not " +
        "verify, with reasons. Can take a couple of minutes."
    )
    suspend fun checkCitations(): CitationCheckReport =
        acadusTask("Acadus: checking citations") { project, indicator -> ReferencesOps(project).checkCitations(indicator) }
}
