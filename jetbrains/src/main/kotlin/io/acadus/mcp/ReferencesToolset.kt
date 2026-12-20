package io.acadus.mcp

import com.intellij.mcpserver.McpToolset
import com.intellij.mcpserver.annotations.McpDescription
import com.intellij.mcpserver.annotations.McpTool
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import io.acadus.adapters.BibSyncService
import io.acadus.adapters.ZoteroAdapter
import io.acadus.engine.kb.CitationCheck
import io.acadus.engine.kb.KnowledgeBaseException
import io.acadus.model.BibConflictKind
import io.acadus.model.ZoteroItem
import io.acadus.model.ZoteroLibrary
import com.intellij.openapi.progress.ProgressIndicator
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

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

/**
 * What `acadus-kb cite-check --json` printed, unchanged: `status` ("success" or "issues"), the `file` that was checked, whether
 * the run was `offline`, the `knowledge_base` it also looked in, the `summary` counts, and one of `entries` per bibliography entry.
 */
@Serializable
data class CitationCheckResult(
    val status: String,
    val file: String? = null,
    val offline: Boolean = false,
    @SerialName("knowledge_base") val knowledgeBase: String? = null,
    val summary: JsonElement,
    val entries: JsonElement
)

/** Zotero browsing and the tracked `.bib` file, as in the Zotero tab. */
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

    /** The Check Citations action's run, with the report as acadus-kb printed it. Looks in [bibPath] (project-relative) or the manuscript's bibliography. */
    fun checkCitations(bibPath: String?, offline: Boolean, only: List<String>, indicator: ProgressIndicator): CitationCheckResult {
        val bib = bibPath?.takeIf { it.isNotBlank() }?.let { project.resolveInProject(it) }
        val report = try {
            CitationCheck.run(project, bib, offline, only.filter { it.isNotBlank() }, indicator).second
        } catch (e: KnowledgeBaseException) {
            toolError(e.message ?: "The citation check failed.")
        }
        val raw = report.raw
        return CitationCheckResult(
            status = report.status,
            file = (raw["file"] as? JsonPrimitive)?.contentOrNull,
            offline = report.offline,
            knowledgeBase = (raw["knowledge_base"] as? JsonPrimitive)?.contentOrNull,
            summary = raw["summary"]!!,
            entries = raw["entries"]!!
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
        "Checks that the entries of the manuscript's .bib file are real papers with the right title, year, authors and venue, " +
        "with acadus-kb cite-check: each entry is looked up in Crossref, OpenAlex and arXiv and comes back verified, mismatch " +
        "(with the fields that differ), not_found (with the closest match when there is one) or skipped. Entries also say whether " +
        "the paper is in the project's knowledge base when one is connected. Returns acadus-kb's JSON report. Needs acadus-kb " +
        "2.1.0 or later (uv tool install acadus-kb) and can take a minute for a long bibliography."
    )
    suspend fun checkCitations(
        @McpDescription("Project-relative path of the .bib file. Default: the first .bib file the manuscript's root document declares.")
        bibPath: String? = null,
        @McpDescription("Use only the knowledge base and the cache of earlier lookups; no network.")
        offline: Boolean = false,
        @McpDescription("Check only the entries with these citation keys.")
        only: List<String>? = null
    ): CitationCheckResult = acadusTask("Acadus: checking citations") { project, indicator ->
        ReferencesOps(project).checkCitations(bibPath, offline, only.orEmpty(), indicator)
    }
}
