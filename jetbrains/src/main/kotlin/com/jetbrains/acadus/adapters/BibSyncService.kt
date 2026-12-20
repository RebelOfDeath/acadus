package com.jetbrains.acadus.adapters

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.diagnostic.thisLogger
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.LocalFileSystem
import com.jetbrains.acadus.engine.latex.LaTeXBibliographyCheck
import com.jetbrains.acadus.engine.latex.LaTeXProjectService
import com.jetbrains.acadus.model.BibConflict
import com.jetbrains.acadus.model.BibConflictKind
import com.jetbrains.acadus.model.BibSyncOutcome
import com.jetbrains.acadus.model.TrackedReference
import com.jetbrains.acadus.model.ZoteroItem
import com.jetbrains.acadus.settings.AcadusProjectSettings
import kotlinx.serialization.json.Json
import kotlinx.serialization.encodeToString
import java.io.File

/**
 * Propagates Zotero items the user has added into the project's `.bib` file (M03.01), without
 * touching entries it didn't write, and detects when that file changed underneath it — a hand
 * edit, an Overleaf pull, a teammate's commit — so those changes go through review instead of
 * being silently overwritten or silently kept while Acadus's own record goes stale.
 */
@Service(Service.Level.PROJECT)
open class BibSyncService(private val project: Project) {

    private val json = Json { prettyPrint = true }

    protected open fun projectBase(): File = File(project.guessProjectDir()?.path ?: project.basePath ?: ".")

    protected open fun fetchBibTexFor(item: ZoteroItem): String? =
        project.service<ZoteroAdapter>().fetchBibTex(item.library, item.key)

    /**
     * The root LaTeX document's own directory, if one can be resolved — `\bibliography{}`/
     * `\addbibresource{}` paths are relative to that document, and latexmk compiles with it as the
     * working directory, so that's where a `.bib` file actually needs to live to be found. Null
     * when no root document exists yet (e.g. a project that hasn't been scaffolded with LaTeX
     * files), in which case [bibFile] falls back to the manuscript root or the project root.
     */
    protected open fun rootDocumentDir(): File? {
        val rootDocument = project.service<LaTeXProjectService>().findRootDocument() ?: return null
        return rootDocument.parent?.path?.let { File(it) }
    }

    private fun manuscriptDir(): File {
        rootDocumentDir()?.let { return it }
        val manuscriptRoot = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state.manuscriptRoot
        return if (manuscriptRoot.isNotBlank()) File(projectBase(), manuscriptRoot) else projectBase()
    }

    private fun bibFile(): File {
        val settings = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        return File(manuscriptDir(), settings.zoteroBibPath.ifBlank { "references.bib" })
    }

    /**
     * The full text of the root document and everything it `\input`s/`\include`s — used to check
     * whether the `.bib` file is actually wired in via `\bibliography{}`/`\addbibresource{}}`.
     * Empty (rather than throwing) when no root document can be resolved.
     */
    protected open fun manuscriptSources(): List<String> {
        val latexProjectService = project.service<LaTeXProjectService>()
        val rootDocument = latexProjectService.findRootDocument() ?: return emptyList()
        return latexProjectService.resolveIncludedFiles(rootDocument).map { file ->
            ReadAction.compute<String, Exception> {
                runCatching { String(file.contentsToByteArray(), Charsets.UTF_8) }.getOrDefault("")
            }
        }
    }

    /**
     * Whether the manuscript actually references the tracked `.bib` file, so LaTeX will render the
     * bibliography rather than silently omitting it. Undetermined cases (no root document found
     * yet) return true to avoid warning before there's anything to warn about.
     */
    fun isBibliographyDeclared(): Boolean {
        val sources = manuscriptSources()
        if (sources.isEmpty()) return true
        return LaTeXBibliographyCheck.isDeclared(sources, bibFile().name)
    }

    /**
     * The `.bib` files the manuscript declares that exist on disk, resolved against the root
     * document's directory, in declaration order. Falls back to the Zotero bibliography file when
     * the manuscript declares none (or none that exist), and is empty only if that is missing too.
     */
    fun bibliographyFiles(): List<File> {
        val dir = manuscriptDir()
        val declared = LaTeXBibliographyCheck.declaredBibFiles(manuscriptSources())
            .map { File(it).let { f -> if (f.isAbsolute) f else File(dir, it) } }
            .filter { it.isFile }
        return declared.ifEmpty { listOf(bibFile()).filter { it.isFile } }
    }

    private fun trackedFile(): File = File(projectBase(), ".acadus/zotero-references.json")

    fun trackedReferences(): List<TrackedReference> {
        val file = trackedFile()
        if (!file.exists()) return emptyList()
        return runCatching { json.decodeFromString<List<TrackedReference>>(file.readText()) }.getOrDefault(emptyList())
    }

    private fun saveTrackedReferences(refs: List<TrackedReference>) {
        val file = trackedFile()
        file.parentFile.mkdirs()
        file.writeText(json.encodeToString(refs))
        refreshVfs(file)
    }

    private fun readBibText(): String = bibFile().takeIf { it.exists() }?.readText() ?: ""

    private fun writeBibText(text: String) {
        val file = bibFile()
        file.parentFile?.mkdirs()
        file.writeText(text)
        refreshVfs(file)
    }

    private fun refreshVfs(file: File) {
        ApplicationManager.getApplication().invokeLater {
            LocalFileSystem.getInstance().refreshAndFindFileByIoFile(file)
        }
    }

    private data class AddAttempt(val outcome: BibSyncOutcome, val bibText: String, val tracked: List<TrackedReference>)

    /** Pure decision step shared by [addReference] and [addReferences] — no I/O beyond the BibTeX fetch. */
    private fun tryAddReference(item: ZoteroItem, bibText: String, tracked: List<TrackedReference>): AddAttempt {
        if (tracked.any { it.zoteroKey == item.key }) {
            return AddAttempt(BibSyncOutcome(success = true, message = "${item.title} is already tracked."), bibText, tracked)
        }

        val fetched = fetchBibTexFor(item)
            ?: return AddAttempt(
                BibSyncOutcome(success = false, message = "Could not fetch a BibTeX export for ${item.title} from Zotero."),
                bibText, tracked
            )

        val newEntry = BibFileParser.parse(fetched).firstOrNull()
            ?: return AddAttempt(
                BibSyncOutcome(success = false, message = "Zotero returned an empty or unparseable BibTeX entry for ${item.title}."),
                bibText, tracked
            )

        if (BibFileParser.parse(bibText).any { it.citeKey == newEntry.citeKey }) {
            return AddAttempt(
                BibSyncOutcome(
                    success = false,
                    message = "Citation key '${newEntry.citeKey}' already exists in ${bibFile().name} and isn't tracked by Acadus. " +
                        "Resolve the key collision in Zotero (or the .bib file) before adding this item."
                ),
                bibText, tracked
            )
        }

        return AddAttempt(
            BibSyncOutcome(success = true, message = "Added ${newEntry.citeKey} to ${bibFile().name}."),
            BibFileParser.insertEntry(bibText, newEntry.rawText),
            tracked + TrackedReference(
                zoteroKey = item.key,
                citeKey = newEntry.citeKey,
                lastSyncedEntryText = newEntry.rawText,
                libraryId = item.library.id,
                libraryIsGroup = item.library.isGroup,
                libraryName = item.library.name
            )
        )
    }

    /** Fetches [item]'s BibTeX from Zotero and appends it to the `.bib` file, tracking it for future sync. */
    fun addReference(item: ZoteroItem): BibSyncOutcome {
        val attempt = tryAddReference(item, readBibText(), trackedReferences())
        if (attempt.outcome.success) {
            writeBibText(attempt.bibText)
            saveTrackedReferences(attempt.tracked)
        }
        return attempt.outcome
    }

    /**
     * Adds every item in [items] — e.g. everything in a Zotero collection — writing the `.bib`
     * file and the tracked-reference sidecar once at the end rather than per item. Per-item
     * outcomes are returned in the same order as [items] so the caller can report what happened
     * to each one (added, already tracked, or failed with why).
     */
    fun addReferences(items: List<ZoteroItem>): List<BibSyncOutcome> {
        var bibText = readBibText()
        var tracked = trackedReferences()
        var changed = false

        val outcomes = items.map { item ->
            val attempt = tryAddReference(item, bibText, tracked)
            if (attempt.outcome.success) {
                bibText = attempt.bibText
                tracked = attempt.tracked
                changed = true
            }
            attempt.outcome
        }

        if (changed) {
            writeBibText(bibText)
            saveTrackedReferences(tracked)
        }
        return outcomes
    }

    /**
     * Removes a tracked reference. If the `.bib` entry drifted from what Acadus last wrote, this
     * refuses to delete it silently — the caller must resolve the conflict first (or pass [force]
     * once the user has explicitly confirmed).
     */
    fun removeReference(citeKey: String, force: Boolean = false): BibSyncOutcome {
        val tracked = trackedReferences()
        val reference = tracked.firstOrNull { it.citeKey == citeKey }
            ?: return BibSyncOutcome(success = false, message = "'$citeKey' is not tracked by Acadus.")

        val currentText = readBibText()
        val currentEntry = BibFileParser.parse(currentText).firstOrNull { it.citeKey == citeKey }
        if (!force && currentEntry != null && currentEntry.rawText != reference.lastSyncedEntryText) {
            return BibSyncOutcome(
                success = false,
                message = "'$citeKey' was edited outside Acadus. Resolve the conflict before removing it.",
                needsConflictResolution = true
            )
        }

        if (currentEntry != null) {
            writeBibText(BibFileParser.removeEntry(currentText, citeKey))
        }
        saveTrackedReferences(tracked.filterNot { it.citeKey == citeKey })
        return BibSyncOutcome(success = true, message = "Removed $citeKey from ${bibFile().name}.")
    }

    /** Compares every tracked reference's fingerprint against the `.bib` file's current content. */
    fun detectConflicts(): List<BibConflict> {
        val currentEntries = BibFileParser.parse(readBibText()).associateBy { it.citeKey }
        return trackedReferences().mapNotNull { reference ->
            val current = currentEntries[reference.citeKey]
            when {
                current == null -> BibConflict(
                    reference.citeKey, BibConflictKind.DELETED_EXTERNALLY, reference.lastSyncedEntryText, null
                )
                current.rawText != reference.lastSyncedEntryText -> BibConflict(
                    reference.citeKey, BibConflictKind.MODIFIED_EXTERNALLY, reference.lastSyncedEntryText, current.rawText
                )
                else -> null
            }
        }
    }

    /**
     * Applies user-reviewed resolutions keyed by citeKey: a non-null value replaces (or restores)
     * the entry and updates its fingerprint to match; null stops tracking it (and removes it from
     * the `.bib` file if it's still there — the user confirmed the external deletion was intentional).
     */
    fun applyConflictResolutions(resolutions: Map<String, String?>) {
        var bibText = readBibText()
        val tracked = trackedReferences().toMutableList()

        for ((citeKey, finalText) in resolutions) {
            val stillPresent = BibFileParser.parse(bibText).any { it.citeKey == citeKey }
            if (finalText == null) {
                if (stillPresent) bibText = BibFileParser.removeEntry(bibText, citeKey)
                tracked.removeAll { it.citeKey == citeKey }
            } else {
                bibText = if (stillPresent) BibFileParser.replaceEntry(bibText, citeKey, finalText)
                else BibFileParser.insertEntry(bibText, finalText)
                val index = tracked.indexOfFirst { it.citeKey == citeKey }
                if (index >= 0) tracked[index] = tracked[index].copy(lastSyncedEntryText = finalText.trim())
            }
        }

        writeBibText(bibText)
        saveTrackedReferences(tracked)
    }
}
