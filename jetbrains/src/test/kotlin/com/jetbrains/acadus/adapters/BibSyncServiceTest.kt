package com.jetbrains.acadus.adapters

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.model.BibConflictKind
import com.jetbrains.acadus.model.ZoteroItem
import com.jetbrains.acadus.model.ZoteroLibrary
import com.jetbrains.acadus.settings.AcadusProjectSettings
import java.io.File
import java.nio.file.Files

class BibSyncServiceTest : BasePlatformTestCase() {

    private lateinit var realBaseDir: File

    private val item = ZoteroItem(
        key = "ABCD1234",
        itemType = "article",
        title = "A Study of Things",
        creatorSummary = "Smith",
        date = "2020",
        doi = "",
        library = ZoteroLibrary.personal()
    )
    private val fetchedBibTex = "@article{smith2020study,\n  title = {A Study of Things}\n}"

    override fun setUp() {
        super.setUp()
        realBaseDir = Files.createTempDirectory("acadus-bibsync").toFile()
        // BasePlatformTestCase reuses one light project across test methods in this class, so a
        // setting a prior test mutated would otherwise leak into later tests depending on run order.
        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        ps.zoteroBibPath = "references.bib"
        ps.manuscriptRoot = ""
    }

    override fun tearDown() {
        try {
            runCatching { realBaseDir.deleteRecursively() }
        } finally {
            super.tearDown()
        }
    }

    private fun newService(
        bibTexByKey: Map<String, String> = mapOf(item.key to fetchedBibTex),
        rootDocumentDir: File? = null,
        manuscriptSources: List<String> = emptyList()
    ): BibSyncService =
        object : BibSyncService(project) {
            override fun projectBase(): File = realBaseDir
            override fun fetchBibTexFor(item: ZoteroItem): String? = bibTexByKey[item.key]
            override fun rootDocumentDir(): File? = rootDocumentDir
            override fun manuscriptSources(): List<String> = manuscriptSources
        }

    private fun bibFile(): File = File(realBaseDir, "references.bib")

    fun testBibliographyFilesAreTheDeclaredOnesThatExist() {
        val paper = File(realBaseDir, "paper").apply { mkdirs() }
        File(paper, "refs.bib").writeText("@misc{a, title={A}}")
        val service = newService(rootDocumentDir = paper, manuscriptSources = listOf("\\bibliography{refs,missing}"))

        assertEquals(listOf(File(paper, "refs.bib")), service.bibliographyFiles())
    }

    fun testBibliographyFilesFallBackToTheZoteroBibAndAreEmptyWithoutOne() {
        assertTrue(newService().bibliographyFiles().isEmpty())

        bibFile().writeText("@misc{a, title={A}}")
        assertEquals(listOf(bibFile()), newService().bibliographyFiles())
    }

    fun testAddReferenceWritesEntryAndTracksIt() {
        val outcome = newService().addReference(item)

        assertTrue(outcome.success)
        assertTrue(bibFile().readText().contains("smith2020study"))
        val tracked = newService().trackedReferences()
        assertEquals(1, tracked.size)
        assertEquals(item.key, tracked[0].zoteroKey)
        assertEquals("smith2020study", tracked[0].citeKey)
    }

    fun testAddReferenceRecordsTheItemsLibraryForDisplay() {
        val groupItem = item.copy(library = ZoteroLibrary("42", "Some Group", isGroup = true))
        val service = newService(bibTexByKey = mapOf(groupItem.key to fetchedBibTex))

        service.addReference(groupItem)

        val tracked = service.trackedReferences().single()
        assertEquals("42", tracked.libraryId)
        assertTrue(tracked.libraryIsGroup)
        assertEquals("Some Group", tracked.libraryName)
    }

    fun testAddReferenceIsIdempotentForAnAlreadyTrackedItem() {
        val service = newService()
        service.addReference(item)

        val outcome = service.addReference(item)

        assertTrue(outcome.success)
        assertEquals(1, BibFileParser.parse(bibFile().readText()).size)
    }

    fun testAddReferenceFailsOnCiteKeyCollisionWithAnUntrackedEntry() {
        bibFile().parentFile.mkdirs()
        bibFile().writeText("@article{smith2020study,\n  title = {Unrelated pre-existing entry}\n}")

        val outcome = newService().addReference(item)

        assertFalse(outcome.success)
        assertTrue(newService().trackedReferences().isEmpty())
    }

    fun testAddReferenceFailsWhenZoteroExportUnavailable() {
        val outcome = newService(bibTexByKey = emptyMap()).addReference(item)

        assertFalse(outcome.success)
    }

    fun testRemoveReferenceDeletesACleanEntry() {
        val service = newService()
        service.addReference(item)

        val outcome = service.removeReference("smith2020study")

        assertTrue(outcome.success)
        assertTrue(BibFileParser.parse(bibFile().readText()).isEmpty())
        assertTrue(service.trackedReferences().isEmpty())
    }

    fun testRemoveReferenceRefusesWhenEntryDriftedExternally() {
        val service = newService()
        service.addReference(item)
        bibFile().writeText("@article{smith2020study,\n  title = {Hand-edited title}\n}")

        val outcome = service.removeReference("smith2020study")

        assertFalse(outcome.success)
        assertTrue(outcome.needsConflictResolution)
        assertEquals(1, service.trackedReferences().size)
        assertTrue(bibFile().readText().contains("Hand-edited title"))
    }

    fun testRemoveReferenceWithForceDeletesDespiteDrift() {
        val service = newService()
        service.addReference(item)
        bibFile().writeText("@article{smith2020study,\n  title = {Hand-edited title}\n}")

        val outcome = service.removeReference("smith2020study", force = true)

        assertTrue(outcome.success)
        assertTrue(service.trackedReferences().isEmpty())
    }

    fun testDetectConflictsIsEmptyWhenNothingChanged() {
        val service = newService()
        service.addReference(item)

        assertTrue(service.detectConflicts().isEmpty())
    }

    fun testDetectConflictsReportsModifiedExternally() {
        val service = newService()
        service.addReference(item)
        bibFile().writeText("@article{smith2020study,\n  title = {Hand-edited title}\n}")

        val conflicts = service.detectConflicts()

        assertEquals(1, conflicts.size)
        assertEquals(BibConflictKind.MODIFIED_EXTERNALLY, conflicts[0].kind)
        assertEquals("smith2020study", conflicts[0].citeKey)
        assertTrue(conflicts[0].currentText!!.contains("Hand-edited title"))
    }

    fun testDetectConflictsReportsDeletedExternally() {
        val service = newService()
        service.addReference(item)
        bibFile().writeText("")

        val conflicts = service.detectConflicts()

        assertEquals(1, conflicts.size)
        assertEquals(BibConflictKind.DELETED_EXTERNALLY, conflicts[0].kind)
        assertNull(conflicts[0].currentText)
    }

    fun testApplyConflictResolutionsRestoresADeletedEntryAndResyncsFingerprint() {
        val service = newService()
        service.addReference(item)
        bibFile().writeText("")

        val conflicts = service.detectConflicts()
        service.applyConflictResolutions(mapOf(conflicts[0].citeKey to conflicts[0].trackedText))

        assertTrue(bibFile().readText().contains("smith2020study"))
        assertTrue(service.detectConflicts().isEmpty())
    }

    fun testApplyConflictResolutionsDroppingTrackingRemovesEntryAndStopsTracking() {
        val service = newService()
        service.addReference(item)
        bibFile().writeText("@article{smith2020study,\n  title = {Hand-edited title}\n}")

        service.applyConflictResolutions(mapOf("smith2020study" to null))

        assertTrue(BibFileParser.parse(bibFile().readText()).isEmpty())
        assertTrue(service.trackedReferences().isEmpty())
    }

    fun testAddReferencesBulkImportsAWholeCollectionInOneWrite() {
        val itemB = ZoteroItem("BBBB", "book", "Another Thing", "Doe", "2019", "", ZoteroLibrary.personal())
        val itemC = ZoteroItem("CCCC", "article", "Unfetchable", "Nobody", "2018", "", ZoteroLibrary.personal())
        val service = newService(
            bibTexByKey = mapOf(
                item.key to fetchedBibTex,
                itemB.key to "@book{doe2019another,\n  title = {Another Thing}\n}"
                // itemC deliberately has no BibTeX export available.
            )
        )
        service.addReference(itemB) // Already tracked before the bulk call.

        val outcomes = service.addReferences(listOf(item, itemB, itemC))

        assertEquals(3, outcomes.size)
        assertTrue(outcomes[0].success)
        assertTrue(outcomes[1].success)
        assertTrue(outcomes[1].message.contains("already tracked"))
        assertFalse(outcomes[2].success)

        val tracked = service.trackedReferences()
        assertEquals(2, tracked.size)
        assertTrue(tracked.any { it.citeKey == "smith2020study" })
        assertTrue(tracked.any { it.citeKey == "doe2019another" })

        val bibEntries = BibFileParser.parse(bibFile().readText())
        assertEquals(2, bibEntries.size)
    }

    fun testAddReferencesWithNoSuccessfulItemsDoesNotWriteFiles() {
        val service = newService(bibTexByKey = emptyMap())

        val outcomes = service.addReferences(listOf(item))

        assertFalse(outcomes[0].success)
        assertFalse(bibFile().exists())
    }

    fun testBibFileIsWrittenUnderTheRootDocumentsDirectoryWhenOneExists() {
        val manuscriptDir = File(realBaseDir, "paper").also { it.mkdirs() }
        val service = newService(rootDocumentDir = manuscriptDir)

        service.addReference(item)

        assertFalse(bibFile().exists())
        assertTrue(File(manuscriptDir, "references.bib").exists())
    }

    fun testBibFileFallsBackToManuscriptRootWhenNoRootDocumentExists() {
        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        ps.manuscriptRoot = "paper"
        val service = newService(rootDocumentDir = null)

        service.addReference(item)

        assertTrue(File(realBaseDir, "paper/references.bib").exists())
    }

    fun testBibFileFallsBackToProjectRootWhenNeitherRootDocumentNorManuscriptRootExist() {
        val service = newService(rootDocumentDir = null)

        service.addReference(item)

        assertTrue(bibFile().exists())
    }

    fun testIsBibliographyDeclaredIsUndeterminedWhenNoRootDocumentIsFound() {
        val service = newService(manuscriptSources = emptyList())

        assertTrue(service.isBibliographyDeclared())
    }

    fun testIsBibliographyDeclaredReflectsTheManuscriptSources() {
        val declared = newService(manuscriptSources = listOf("\\bibliography{references}"))
        val notDeclared = newService(manuscriptSources = listOf("\\documentclass{article}"))

        assertTrue(declared.isBibliographyDeclared())
        assertFalse(notDeclared.isBibliographyDeclared())
    }
}
