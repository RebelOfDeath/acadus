package io.acadus.mcp

import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.intellij.testFramework.replaceService
import io.acadus.adapters.OverleafSyncAdapter
import io.acadus.engine.ProjectScaffolder
import io.acadus.model.ArtifactKind
import io.acadus.model.Binding
import io.acadus.model.OverleafSyncConflict
import io.acadus.model.ProposedRewrite
import io.acadus.settings.AcadusProjectSettings
import io.acadus.settings.AcadusSettings
import io.acadus.settings.LaTeXEngine
import io.acadus.settings.LatexPdfSync
import java.io.File
import java.nio.file.Files

/** The decision logic the MCP tools add on top of the engine, driven without an MCP server. */
class AcadusMcpOpsTest : BasePlatformTestCase() {

    private lateinit var savedAppState: AcadusSettings.State
    private lateinit var savedProjectState: AcadusProjectSettings.State

    override fun setUp() {
        super.setUp()
        // App settings outlive the test, and the light project is shared with other test
        // classes, so both are restored afterwards.
        savedAppState = AcadusSettings.getInstance().state.copy()
        savedProjectState = AcadusProjectSettings.getInstance(project).state.copy()
    }

    override fun tearDown() {
        try {
            AcadusSettings.getInstance().loadState(savedAppState)
            AcadusProjectSettings.getInstance(project).loadState(savedProjectState)
            AcadusMcpSession.getInstance(project).clearRewrites()
            AcadusMcpSession.getInstance(project).setOverleafConflicts(emptyList())
        } finally {
            super.tearDown()
        }
    }

    private fun assertToolError(fragment: String, block: () -> Unit) {
        try {
            block()
        } catch (error: AcadusToolException) {
            assertTrue("expected '$fragment' in '${error.message}'", error.message.orEmpty().contains(fragment))
            return
        }
        fail("expected a tool error mentioning '$fragment'")
    }

    // --- settings ---

    fun testEnumSettingsAreCaseInsensitiveAndValidated() {
        val ops = SettingsOps(project)
        assertEquals("XELATEX", ops.update("latexEngine", "xelatex").value)
        assertEquals(LaTeXEngine.XELATEX, AcadusSettings.getInstance().state.latexEngine)
        assertToolError("one of LATEXMK") { ops.update("latexEngine", "word") }
    }

    fun testIntegerAndBooleanSettingsRejectBadValues() {
        val ops = SettingsOps(project)
        assertToolError("integer from") { ops.update("executionTimeoutSeconds", "0") }
        assertToolError("true or false") { ops.update("autoRegenOnSave", "yes") }
        assertEquals("true", ops.update("autoRegenOnSave", "true").value)
        val claims = io.acadus.settings.AcadusSettings.getInstance().state
        val broken = claims.rulesOnBroken
        val rewrite = claims.rewriteOnRegenerate
        try {
            assertEquals("SUGGEST", ops.update("rulesOnBroken", "suggest").value)
            assertEquals("true", ops.update("rewriteOnRegenerate", "true").value)
            val keys = ops.report().settings.map { it.key }
            assertEquals(
                listOf("rulesFindClaims", "rulesOnBroken", "rewriteOnRegenerate", "agentDefaultEngine"),
                keys.subList(keys.indexOf("rulesFindClaims"), keys.indexOf("agentDefaultEngine") + 1)
            )
        } finally {
            claims.rulesOnBroken = broken
            claims.rewriteOnRegenerate = rewrite
        }
        val before = claims.rulesFindClaims
        try {
            assertEquals("AUTOMATIC", ops.update("rulesFindClaims", "automatic").value)
            assertEquals(io.acadus.settings.RulesFindClaims.AUTOMATIC, claims.rulesFindClaims)
        } finally {
            claims.rulesFindClaims = before
        }
    }

    fun testReadOnlyAndUnknownSettingsAreRefused() {
        val ops = SettingsOps(project)
        assertToolError("acadus_prepare_template_migration") { ops.update("paperTemplate", "acm") }
        assertToolError("Unknown setting") { ops.update("nope", "x") }
    }

    fun testGeneratedValuesPathIsResolvedFromTheProject() {
        SettingsOps(project).update("generatedValuesPath", "paper/values.tex")
        assertEquals("paper/values.tex", AcadusProjectSettings.getInstance(project).generatedValuesPath())
        SettingsOps(project).update("generatedValuesPath", "  ")
        assertEquals(AcadusProjectSettings.DEFAULT_GENERATED_VALUES_PATH, AcadusProjectSettings.getInstance(project).generatedValuesPath())
    }

    fun testProjectSettingsApplyToThisProject() {
        val ops = SettingsOps(project)
        ops.update("latexPdfSync", "auto")
        ops.update("manuscriptRoot", "manuscript")
        val state = AcadusProjectSettings.getInstance(project).state
        assertEquals(LatexPdfSync.AUTO, state.latexPdfSync)
        assertEquals("manuscript/", state.manuscriptRoot)
    }

    fun testExecutableSettingsAreFlaggedForConfirmation() {
        val ops = SettingsOps(project)
        assertTrue(ops.setting("claudeCliExecutablePath").choosesExecutable)
        assertTrue(ops.setting("codexExecutablePath").choosesExecutable)
        assertFalse(ops.setting("latexEngine").choosesExecutable)
    }

    fun testUnknownSecretIsRefused() {
        assertToolError("Unknown secret") { SettingsOps(project).setSecret("github_token", "x") }
    }

    // --- rewrites ---

    private fun proposeRewrite(text: String, original: String, proposed: String): String {
        myFixture.addFileToProject("paper/main.tex", text)
        val start = text.indexOf(original)
        val binding = Binding("acc", "paper/main.tex", start, start + original.length, ArtifactKind.VALUE, "0.91")
        val rewrite = ProposedRewrite(binding, original, proposed, sentenceStartOffset = start, sentenceEndOffset = start + original.length)
        return AcadusMcpSession.getInstance(project).addRewrites(listOf(rewrite)).keys.single()
    }

    private fun manuscriptText(): String {
        val vf = myFixture.findFileInTempDir("paper/main.tex")
        return FileDocumentManager.getInstance().getDocument(vf)!!.text
    }

    fun testNoOpRewritesAreNotParked() {
        val binding = Binding("acc", "paper/main.tex", 0, 1, ArtifactKind.VALUE)
        val stored = AcadusMcpSession.getInstance(project).addRewrites(listOf(ProposedRewrite(binding, "same", "same")))
        assertTrue(stored.isEmpty())
    }

    fun testApplyRewriteWritesProposalAndClearsIt() {
        val id = proposeRewrite("Intro.\n\nAccuracy rose to 0.91 here.\n", "Accuracy rose to 0.91 here.", "Accuracy rose to 0.95 here.")
        val decision = RegenerationOps(project).applyRewrite(id, null)
        assertTrue(decision.reason, decision.applied)
        assertEquals("Intro.\n\nAccuracy rose to 0.95 here.\n", manuscriptText())
        assertTrue(RegenerationOps(project).pendingRewrites().rewrites.isEmpty())
        assertTrue(AcadusProjectSettings.getInstance(project).state.onboardingApproved)
    }

    fun testApplyRewriteAcceptsAnEditedReplacement() {
        val id = proposeRewrite("Accuracy rose to 0.91.\n", "Accuracy rose to 0.91.", "Accuracy rose to 0.95.")
        RegenerationOps(project).applyRewrite(id, "Accuracy improved to 0.95.")
        assertEquals("Accuracy improved to 0.95.\n", manuscriptText())
    }

    fun testApplyRewriteIsSkippedWhenThePassageChanged() {
        val id = proposeRewrite("Accuracy rose to 0.91.\n", "Accuracy rose to 0.91.", "Accuracy rose to 0.95.")
        myFixture.openFileInEditor(myFixture.findFileInTempDir("paper/main.tex"))
        com.intellij.openapi.command.WriteCommandAction.runWriteCommandAction(project) {
            myFixture.editor.document.setText("Accuracy fell to 0.80.\n")
        }
        val decision = RegenerationOps(project).applyRewrite(id, null)
        assertFalse(decision.applied)
        assertTrue(decision.reason, decision.reason!!.contains("changed"))
        assertEquals("Accuracy fell to 0.80.\n", manuscriptText())
        // A skipped rewrite stays pending so the agent can discard it explicitly.
        assertEquals(1, RegenerationOps(project).pendingRewrites().rewrites.size)
    }

    fun testDiscardAllRewrites() {
        proposeRewrite("a b c\n", "a b c", "a b d")
        RegenerationOps(project).discardRewrite("all")
        assertTrue(RegenerationOps(project).pendingRewrites().rewrites.isEmpty())
        assertToolError("No pending rewrite") { RegenerationOps(project).applyRewrite("rw999", null) }
    }

    // --- Overleaf conflicts ---

    private fun overleafWithSyncRoot(): File {
        val root = Files.createTempDirectory("acadus-sync-root").toFile()
        val adapter = object : OverleafSyncAdapter(project) {
            override fun syncRootDir(): File = root
        }
        project.replaceService(OverleafSyncAdapter::class.java, adapter, testRootDisposable)
        return root
    }

    fun testOverleafResolutionsWriteTheChosenSide() {
        val root = overleafWithSyncRoot()
        File(root, "main.tex").writeText("local main")
        File(root, "old.tex").writeText("local old")
        AcadusMcpSession.getInstance(project).setOverleafConflicts(listOf(
            OverleafSyncConflict("main.tex", "local main", "overleaf main"),
            OverleafSyncConflict("old.tex", "local old", null),
            OverleafSyncConflict("intro.tex", null, "overleaf intro"),
            OverleafSyncConflict("abstract.tex", "local abstract", "overleaf abstract")
        ))

        val report = OverleafOps(project).resolve(listOf(
            ConflictResolution("main.tex", "take_overleaf"),
            ConflictResolution("old.tex", "take_overleaf"),
            ConflictResolution("intro.tex", "custom", "merged intro")
        ))

        assertEquals("overleaf main", File(root, "main.tex").readText())
        assertFalse(File(root, "old.tex").exists())
        assertEquals("merged intro", File(root, "intro.tex").readText())
        assertEquals(listOf("abstract.tex"), report.remainingConflicts)
        root.deleteRecursively()
    }

    fun testOverleafBinaryConflictsAreReportedWithoutContentAndRefuseCustom() {
        val root = overleafWithSyncRoot()
        AcadusMcpSession.getInstance(project).setOverleafConflicts(listOf(
            OverleafSyncConflict("a.png", null, null, binary = true, localSize = 5, remoteSize = 6, remoteCopy = "a.overleaf.png")
        ))
        val ops = OverleafOps(project)

        val shown = ops.showConflict("a.png")
        assertEquals(true, shown.binary)
        assertNull(shown.localContent)
        assertNull(shown.overleafContent)
        assertEquals(5L, shown.localSize)
        assertEquals(6L, shown.overleafSize)
        assertEquals("a.overleaf.png", shown.overleafCopy)
        assertToolError("binary file") { ops.resolve(listOf(ConflictResolution("a.png", "custom", "x"))) }
        root.deleteRecursively()
    }

    fun testOverleafResolutionRefusesUnknownPathsAndEscapes() {
        val root = overleafWithSyncRoot()
        AcadusMcpSession.getInstance(project).setOverleafConflicts(listOf(OverleafSyncConflict("../escape.tex", "a", "b")))
        assertToolError("No outstanding Overleaf conflict") { OverleafOps(project).resolve(listOf(ConflictResolution("other.tex", "delete"))) }
        assertToolError("outside the sync root") { OverleafOps(project).resolve(listOf(ConflictResolution("../escape.tex", "take_overleaf"))) }
        assertFalse(File(root.parentFile, "escape.tex").exists())
        assertToolError("needs content") {
            AcadusMcpSession.getInstance(project).setOverleafConflicts(listOf(OverleafSyncConflict("main.tex", "a", "b")))
            OverleafOps(project).resolve(listOf(ConflictResolution("main.tex", "custom")))
        }
        root.deleteRecursively()
    }

    // --- project setup ---

    fun testInitializeDryRunTouchesNothing() {
        val templateBefore = AcadusProjectSettings.getInstance(project).state.paperTemplate
        val report = ProjectSetupOps(project).initialize("paper", "acm", ProjectScaffolder.ScaffoldOptions(), dryRun = true)
        assertTrue(report.dryRun)
        assertTrue(report.created.toString(), report.created.any { it.contains("manifest.yaml") })
        assertTrue(report.created.toString(), report.created.any { it.contains("acmart.cls") })
        assertEquals(templateBefore, AcadusProjectSettings.getInstance(project).state.paperTemplate)
    }

    fun testUnknownTemplateIsRefusedInsteadOfFallingBackToPlain() {
        assertToolError("Unknown template") {
            ProjectSetupOps(project).initialize("paper", "nature", ProjectScaffolder.ScaffoldOptions(), dryRun = true)
        }
    }

    fun testApplyWithoutPendingMigrationIsRefused() {
        assertToolError("No template migration is pending") { ProjectSetupOps(project).applyMigration(true, emptyList(), emptyList()) }
        assertToolError("Unknown skill") { ProjectSetupOps(project).installSkill("nope", true) }
    }

    // --- provenance ---

    fun testRunLogIdsCannotEscapeTheRunsFolder() {
        val acadus = File(project.basePath!!, ".acadus")
        acadus.mkdirs()
        try {
            assertToolError("Invalid run id") { ProvenanceOps(project).readRunLog("../../etc/passwd", "stderr", 100) }
            assertToolError("No run") { ProvenanceOps(project).readRunLog("train-2026", "stderr", 100) }
        } finally {
            acadus.deleteRecursively()
        }
    }

    fun testUninitializedProjectPointsAtInitialize() {
        File(project.basePath!!, ".acadus").deleteRecursively()
        val status = ProvenanceOps(project).status(reindex = false)
        assertFalse(status.acadusEnabled)
        assertTrue(status.nextSteps.single().contains("acadus_initialize_project"))
        assertToolError("acadus_initialize_project") { ProvenanceOps(project).listProducers() }
    }
}
