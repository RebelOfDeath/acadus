package com.jetbrains.acadus

import com.intellij.openapi.components.service
import com.intellij.openapi.progress.EmptyProgressIndicator
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.engine.PaperTemplate
import com.jetbrains.acadus.engine.ProjectScaffolder
import com.jetbrains.acadus.engine.TemplateMigrationService
import com.jetbrains.acadus.settings.AcadusSettings
import java.io.File

class TemplateMigrationServiceTest : BasePlatformTestCase() {

    private var originalClaudeCliPath: String = ""

    // These tests exercise the deterministic file-swap/apply/discard orchestration only -- they
    // must never shell out to a real `claude` CLI (slow, network-dependent, costs real API usage,
    // and would make this suite flaky on machines without Claude Code configured). Pointing the
    // setting at a nonexistent binary makes ClaudeCli's process launch fail immediately, which
    // TemplateMigrationService.reconcileWithClaude() already degrades gracefully from. The real
    // agentic path is covered separately by the opt-in ClaudeAgentIntegrationTest.
    override fun setUp() {
        super.setUp()
        originalClaudeCliPath = AcadusSettings.getInstance().state.claudeCliExecutablePath
        AcadusSettings.getInstance().state.claudeCliExecutablePath = "/nonexistent/claude-not-installed"
    }

    override fun tearDown() {
        try {
            AcadusSettings.getInstance().state.claudeCliExecutablePath = originalClaudeCliPath
        } finally {
            super.tearDown()
        }
    }

    private fun tempDir(): File = kotlin.io.path.createTempDirectory().toFile()

    private fun scaffoldTempProject(template: String): File {
        val dir = tempDir()
        ProjectScaffolder.scaffold(dir, "paper", ProjectScaffolder.ScaffoldOptions(paperTemplate = template))
        return dir
    }

    private fun runGit(dir: File, vararg args: String) {
        ProcessBuilder("git", *args).directory(dir).start().waitFor()
    }

    fun testGitStatusNoRepoIsTreatedAsClean() {
        val dir = tempDir()
        val status = project.service<TemplateMigrationService>().checkGitStatus(dir)
        assertFalse(status.isRepo)
        assertTrue(status.isClean)
    }

    fun testGitStatusDetectsUncommittedChanges() {
        val dir = tempDir()
        runGit(dir, "init")
        File(dir, "untracked.txt").writeText("hello")

        val status = project.service<TemplateMigrationService>().checkGitStatus(dir)
        assertTrue(status.isRepo)
        assertFalse(status.isClean)
        assertEquals(1, status.changedFiles.size)
    }

    fun testGitStatusCleanAfterCommit() {
        val dir = tempDir()
        runGit(dir, "init")
        runGit(dir, "config", "user.email", "test@example.com")
        runGit(dir, "config", "user.name", "Test")
        File(dir, "file.txt").writeText("hello")
        runGit(dir, "add", ".")
        runGit(dir, "commit", "-m", "init")

        val status = project.service<TemplateMigrationService>().checkGitStatus(dir)
        assertTrue(status.isRepo)
        assertTrue(status.isClean)
    }

    fun testPrepareMigrationSwapsInfraFilesAndNeverTouchesRealManuscript() {
        val dir = scaffoldTempProject(PaperTemplate.ACM.id)
        val mainTexFile = File(dir, "paper/main.tex")
        val realContentAfterEdit = mainTexFile.readText().replace("Your Paper Title", "A Totally Real Contribution")
        mainTexFile.writeText(realContentAfterEdit)

        val service = project.service<TemplateMigrationService>()
        val result = service.prepareMigration(dir, "paper", PaperTemplate.ACM, PaperTemplate.IEEE, EmptyProgressIndicator())
        assertTrue("prepareMigration should succeed: ${result.exceptionOrNull()}", result.isSuccess)
        val preview = result.getOrThrow()

        // Old template's infra files are gone from the shadow copy, new template's are present.
        assertFalse(File(preview.shadowManuscriptDir, "acmart.cls").exists())
        assertFalse(File(preview.shadowManuscriptDir, "ACM-Reference-Format.bst").exists())
        assertTrue(File(preview.shadowManuscriptDir, "IEEEtran.cls").exists())
        assertTrue(File(preview.shadowManuscriptDir, "IEEEtran.bst").exists())

        // references.bib is a content file -- present regardless of which template it came from.
        assertTrue(File(preview.shadowManuscriptDir, "references.bib").exists())

        // The real manuscript directory is never touched by preparing a preview.
        assertTrue(File(dir, "paper/acmart.cls").exists())
        assertFalse(File(dir, "paper/IEEEtran.cls").exists())
        assertEquals("real main.tex must never be touched by prepareMigration", realContentAfterEdit, mainTexFile.readText())

        service.discardMigration(preview)
        assertFalse("discardMigration should remove the scratch dir", File(dir, ".acadus/migration-shadow").exists())
    }

    fun testApplyPartialAppliesInfraChangesAutomaticallyAndPersistsTemplate() {
        val dir = scaffoldTempProject(PaperTemplate.PLAIN.id)
        val service = project.service<TemplateMigrationService>()
        val result = service.prepareMigration(dir, "paper", PaperTemplate.PLAIN, PaperTemplate.ACM, EmptyProgressIndicator())
        assertTrue(result.isSuccess)
        val preview = result.getOrThrow()

        // Claude is stubbed out (fake CLI path), so it never touches main.tex -- nothing for the
        // partial-accept review to show, only the deterministic infra swap.
        assertTrue("no content changes expected when Claude never ran", service.contentCandidates(preview).isEmpty())
        assertEquals(2, service.infraChanges(preview).size)

        service.applyPartial(dir, preview, emptyMap(), PaperTemplate.ACM)

        // Infra changes are applied regardless of the (empty) content results map.
        assertTrue(File(dir, "paper/acmart.cls").exists())
        assertTrue(File(dir, "paper/ACM-Reference-Format.bst").exists())
        assertTrue(File(dir, "paper/main.tex").exists())
        assertFalse("shadow scratch dir should be cleaned up after apply", File(dir, ".acadus/migration-shadow").exists())

        // applyPartial persists through the fixture's own AcadusProjectSettings service (keyed
        // by `project`, not `dir` -- same fixture/temp-dir split ProjectScaffolderTest already
        // relies on elsewhere in this suite).
        val ps = com.jetbrains.acadus.settings.AcadusProjectSettings.getInstance(project).state
        assertEquals("persisted template should update to the new one", "acm", ps.paperTemplate)
    }

    fun testApplyPartialSwapsStyleSkillAndClaudeMdSnippet() {
        val dir = scaffoldTempProject(PaperTemplate.ACM.id)
        // Sanity: scaffolding actually installed ACM's skill + CLAUDE.md snippet.
        assertTrue(File(dir, ".claude/skills/style-acm/SKILL.md").exists())
        assertTrue(File(dir, "CLAUDE.md").readText().contains("ACM manuscript style"))

        val service = project.service<TemplateMigrationService>()
        val result = service.prepareMigration(dir, "paper", PaperTemplate.ACM, PaperTemplate.IEEE, EmptyProgressIndicator())
        assertTrue(result.isSuccess)
        val preview = result.getOrThrow()

        service.applyPartial(dir, preview, emptyMap(), PaperTemplate.IEEE)

        assertFalse("old style skill should be removed", File(dir, ".claude/skills/style-acm").exists())
        assertTrue("new style skill should be installed", File(dir, ".claude/skills/style-ieee/SKILL.md").exists())

        val claudeMd = File(dir, "CLAUDE.md").readText()
        assertFalse("old CLAUDE.md snippet should be removed", claudeMd.contains("ACM manuscript style"))
        assertTrue("new CLAUDE.md snippet should be appended", claudeMd.contains("IEEE manuscript style"))
    }

    /**
     * Regression test for a real bug: a project scaffolded before per-project template tracking
     * existed (or otherwise out of sync) has [AcadusProjectSettings.State.paperTemplate] defaulted
     * to "plain" even though ACM's skill/snippet/infra files are actually on disk. Migrating with
     * that wrong "from" must still clean everything up, because the swap logic scans disk rather
     * than trusting the recorded value — see [TemplateMigrationService.swapStyleSkillAndClaudeSnippet].
     */
    fun testMigrationCleansUpEvenWhenFromTemplateIsStale() {
        val dir = scaffoldTempProject(PaperTemplate.ACM.id)
        assertTrue(File(dir, ".claude/skills/style-acm/SKILL.md").exists())
        assertTrue(File(dir, "CLAUDE.md").readText().contains("ACM manuscript style"))

        val service = project.service<TemplateMigrationService>()
        // Simulate the stale-setting bug: claim we're migrating from PLAIN even though ACM's
        // files are actually on disk (exactly what a never-backfilled paperTemplate setting would
        // report for a project scaffolded before that field existed).
        val result = service.prepareMigration(dir, "paper", PaperTemplate.PLAIN, PaperTemplate.IEEE, EmptyProgressIndicator())
        assertTrue(result.isSuccess)
        val preview = result.getOrThrow()

        // The mechanical infra swap must not leave ACM's files sitting alongside IEEE's just
        // because the (wrong) "from" claimed there was nothing to remove.
        assertFalse(File(preview.shadowManuscriptDir, "acmart.cls").exists())
        assertTrue(File(preview.shadowManuscriptDir, "IEEEtran.cls").exists())

        service.applyPartial(dir, preview, emptyMap(), PaperTemplate.IEEE)

        assertFalse("stale from-template must not prevent cleanup", File(dir, ".claude/skills/style-acm").exists())
        assertTrue(File(dir, ".claude/skills/style-ieee/SKILL.md").exists())
        val claudeMd = File(dir, "CLAUDE.md").readText()
        assertFalse(claudeMd.contains("ACM manuscript style"))
        assertTrue(claudeMd.contains("IEEE manuscript style"))
    }

    /**
     * Regression test for a real bug: a paper split into per-section .tex files (a common layout
     * for longer papers) had those section files fall outside the hardcoded
     * `main.tex`/`references.bib` "content" allowlist, so if Claude Code touched one during
     * reconciliation it was misclassified as deterministic venue infrastructure and auto-applied
     * by [TemplateMigrationService.applyPartial] without ever reaching the partial-accept review —
     * silently overwriting real author content. A section file must be treated exactly like
     * main.tex: reviewable, and never written unless the caller's content results say so.
     */
    fun testSectionFileChangeIsReviewedNotAutoApplied() {
        val dir = scaffoldTempProject(PaperTemplate.ACM.id)
        File(dir, "paper/sections").mkdirs()
        val sectionFile = File(dir, "paper/sections/intro.tex")
        sectionFile.writeText("\\section{Introduction}\nOriginal intro text.\n")
        val mainTexFile = File(dir, "paper/main.tex")
        mainTexFile.writeText(mainTexFile.readText().replace("\\end{document}", "\\input{sections/intro}\n\\end{document}"))

        val service = project.service<TemplateMigrationService>()

        // A fake `claude` CLI that "reconciles" both main.tex and a section file, simulating
        // Claude Code following main.tex's \input into sections/intro.tex during migration.
        val fakeClaudeScript = File(dir, "fake-claude.sh")
        fakeClaudeScript.writeText(
            """
            #!/bin/sh
            echo '% reconciled for IEEE' >> main.tex
            echo '% reconciled for IEEE' >> sections/intro.tex
            echo '{"is_error":false,"result":"stub: reconciled for IEEE"}'
            """.trimIndent()
        )
        fakeClaudeScript.setExecutable(true)
        AcadusSettings.getInstance().state.claudeCliExecutablePath = fakeClaudeScript.absolutePath

        val result = service.prepareMigration(dir, "paper", PaperTemplate.ACM, PaperTemplate.IEEE, EmptyProgressIndicator())
        assertTrue("prepareMigration should succeed: ${result.exceptionOrNull()}", result.isSuccess)
        val preview = result.getOrThrow()

        val contentPaths = service.contentCandidates(preview).map { it.path }.toSet()
        assertTrue("section file change must be reviewable content, not auto-applied infra",
            "sections/intro.tex" in contentPaths)
        assertTrue("main.tex must still be reviewable content", "main.tex" in contentPaths)
        assertTrue("only known template files count as infra",
            service.infraChanges(preview).none { it.path == "sections/intro.tex" })

        // The user reviews and accepts only main.tex's change, rejecting the section file's.
        val mainCandidate = service.contentCandidates(preview).single { it.path == "main.tex" }
        service.applyPartial(dir, preview, mapOf("main.tex" to mainCandidate.incomingContent), PaperTemplate.IEEE)

        assertTrue(File(dir, "paper/main.tex").readText().contains("reconciled for IEEE"))
        assertEquals("a rejected section-file change must never be written to the real manuscript",
            "\\section{Introduction}\nOriginal intro text.\n", sectionFile.readText())
    }

    fun testApplyPartialWritesExactlyTheProvidedContentResult() {
        val dir = scaffoldTempProject(PaperTemplate.ACM.id)
        val service = project.service<TemplateMigrationService>()

        // A minimal `claude` CLI stand-in that deterministically "reconciles" main.tex (in
        // whatever directory it's invoked from -- prepareMigration sets that to the shadow copy)
        // and reports success, so this test exercises the real content-diff path without needing
        // the actual Claude Code CLI or network access.
        val fakeClaudeScript = File(dir, "fake-claude.sh")
        fakeClaudeScript.writeText(
            """
            #!/bin/sh
            echo '% reconciled for IEEE' >> main.tex
            echo '{"is_error":false,"result":"stub: reconciled for IEEE"}'
            """.trimIndent()
        )
        fakeClaudeScript.setExecutable(true)
        AcadusSettings.getInstance().state.claudeCliExecutablePath = fakeClaudeScript.absolutePath

        val result = service.prepareMigration(dir, "paper", PaperTemplate.ACM, PaperTemplate.IEEE, EmptyProgressIndicator())
        assertTrue("prepareMigration should succeed: ${result.exceptionOrNull()}", result.isSuccess)
        val preview = result.getOrThrow()

        val candidates = service.contentCandidates(preview)
        assertEquals(1, candidates.size)
        assertEquals("main.tex", candidates[0].path)
        assertTrue(candidates[0].incomingContent!!.contains("reconciled for IEEE"))

        // A hand-picked hybrid -- neither the untouched real content nor the full incoming
        // content -- simulating a user who pulled in only part of the diff via the partial-accept
        // dialog. applyPartial must write this verbatim rather than falling back to a whole-file
        // copy of either side.
        val partiallyMergedContent = candidates[0].currentContent + "\n% only this line was pulled in\n"
        service.applyPartial(dir, preview, mapOf("main.tex" to partiallyMergedContent), PaperTemplate.IEEE)

        assertEquals(partiallyMergedContent, File(dir, "paper/main.tex").readText())
        // Infra swap still happens alongside the content result.
        assertTrue(File(dir, "paper/IEEEtran.cls").exists())
        assertFalse(File(dir, "paper/acmart.cls").exists())
    }
}
