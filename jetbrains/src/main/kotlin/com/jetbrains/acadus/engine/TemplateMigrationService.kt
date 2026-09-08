package com.jetbrains.acadus.engine

import com.intellij.execution.process.CapturingProcessHandler
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.vfs.VfsUtil
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.adapters.ClaudeCli
import com.jetbrains.acadus.engine.latex.LaTeXCompilationService
import com.jetbrains.acadus.engine.latex.LaTeXPdfSyncService
import com.jetbrains.acadus.settings.AcadusProjectSettings
import com.jetbrains.acadus.settings.AcadusSettings
import com.jetbrains.acadus.ui.DiffCandidate
import java.io.File

/**
 * Migrates a manuscript from one bundled [PaperTemplate] to another — e.g. resubmitting to a
 * different venue after a rejection. Never touches the real manuscript directly: it builds a
 * shadow copy, swaps the venue-specific class/style files mechanically, has Claude Code reconcile
 * the real content (`main.tex`) against the new venue's conventions, and compile-checks the
 * result. The caller reviews the venue-file changes (auto-applied) and content-file changes
 * (partial-accept, per hunk) before [applyPartial] writes anything back — see
 * [TemplateMigrationReviewDialog][com.jetbrains.acadus.ui.TemplateMigrationReviewDialog].
 */
@Service(Service.Level.PROJECT)
class TemplateMigrationService(private val project: Project) {

    /**
     * Filenames any bundled template provides as venue infrastructure (class/style/bst files,
     * template-authored boilerplate like NeurIPS's `checklist.tex`) — deterministic byproducts of
     * the template choice, safe to swap and apply without review. `main.tex` and `references.bib`
     * are excluded even though every template lists them: they carry real user content.
     *
     * Deliberately NOT "everything except main.tex/references.bib": a paper split across multiple
     * `.tex` files (sections included via `\input`/`\include`) has real user content in those
     * files too, and they must go through the same content review as main.tex rather than being
     * silently auto-applied as if they were deterministic template output.
     */
    private val infraFiles: Set<String> =
        PaperTemplate.entries.flatMap { it.manuscriptFiles }.toSet() - setOf("main.tex", "references.bib")

    private val claudeTimeoutMs = 300_000

    data class GitStatus(val isRepo: Boolean, val isClean: Boolean, val changedFiles: List<String>)

    data class MigrationPreview(
        val shadowManuscriptDir: File,
        val realManuscriptDir: File,
        val changes: List<DirDiffUtil.Change>,
        val compileSucceeded: Boolean,
        val compileErrorSummary: String?,
        val claudeSummary: String
    )

    /** Untracked/uncommitted changes in [baseDir], or a clean/no-repo result if there's nothing to check. */
    fun checkGitStatus(baseDir: File): GitStatus {
        if (!File(baseDir, ".git").exists()) return GitStatus(isRepo = false, isClean = true, changedFiles = emptyList())
        return try {
            val process = ProcessBuilder("git", "status", "--porcelain").directory(baseDir).start()
            val output = process.inputStream.bufferedReader().readText()
            process.waitFor()
            val files = output.lines().filter { it.isNotBlank() }
            GitStatus(isRepo = true, isClean = files.isEmpty(), changedFiles = files)
        } catch (_: Exception) {
            GitStatus(isRepo = false, isClean = true, changedFiles = emptyList())
        }
    }

    private fun shadowRoot(baseDir: File) = File(baseDir, ".acadus/migration-shadow")

    /**
     * Appends the shadow dir to .gitignore so it never lands in a commit, mirroring
     * [com.jetbrains.acadus.adapters.OverleafSyncAdapter.ensureShadowIgnored]. `ProjectScaffolder`
     * writes this entry for newly scaffolded projects, but a project scaffolded before that fix
     * shipped would otherwise have no `.gitignore` entry for it at all, so this self-heals here too.
     */
    private fun ensureShadowIgnored(baseDir: File) {
        val entry = ".acadus/migration-shadow/"
        val gitignore = File(baseDir, ".gitignore")
        val existing = if (gitignore.exists()) gitignore.readText() else ""
        if (existing.contains(entry)) return
        gitignore.writeText(if (existing.isBlank()) "$entry\n" else "$existing\n$entry\n")
        VfsUtil.markDirtyAndRefresh(false, false, false, gitignore)
    }

    /**
     * Builds and reconciles a shadow copy of the manuscript. Nothing in [baseDir] outside
     * `.acadus/migration-shadow/` is modified. Runs on a background thread — pass a real
     * [indicator] so progress text reaches the user.
     */
    fun prepareMigration(
        baseDir: File,
        manuscriptRoot: String,
        fromTemplate: PaperTemplate,
        toTemplate: PaperTemplate,
        indicator: ProgressIndicator
    ): Result<MigrationPreview> = runCatching {
        ensureShadowIgnored(baseDir)
        val realDir = File(baseDir, manuscriptRoot)
        val shadowParent = shadowRoot(baseDir)
        shadowParent.deleteRecursively() // only one migration preview in flight at a time
        val shadowDir = File(shadowParent, "manuscript")
        shadowDir.mkdirs()

        indicator.text = "Copying manuscript..."
        realDir.copyRecursively(shadowDir, overwrite = true)

        indicator.text = "Swapping ${fromTemplate.displayName} files for ${toTemplate.displayName}..."
        swapInfraFiles(shadowDir, toTemplate)

        indicator.text = "Asking Claude Code to reconcile main.tex for ${toTemplate.displayName}..."
        val claudeSummary = reconcileWithClaude(shadowDir, toTemplate, indicator)

        // Snapshot before compiling: the diff must reflect what migration did (infra swap +
        // content reconciliation), not whatever build artifacts (.aux/.log/.pdf/missfont.log/...)
        // the sanity-compile below incidentally leaves next to main.tex.
        val before = DirDiffUtil.snapshot(realDir)
        val after = DirDiffUtil.snapshot(shadowDir)

        indicator.text = "Compiling migrated manuscript..."
        val compileResult = runCatching {
            project.service<LaTeXCompilationService>().compile("main.tex", shadowDir.absolutePath, indicator)
        }.getOrNull()

        MigrationPreview(
            shadowManuscriptDir = shadowDir,
            realManuscriptDir = realDir,
            changes = DirDiffUtil.diff(before, after),
            compileSucceeded = compileResult?.success == true,
            compileErrorSummary = compileResult?.errors?.firstOrNull()?.message,
            claudeSummary = claudeSummary
        )
    }

    /**
     * Removes any OTHER bundled template's venue files actually present in [shadowDir] (not just
     * the recorded "from" template's — see [swapStyleSkillAndClaudeSnippet] for why trusting that
     * alone is unreliable) and drops in [to]'s, leaving user content files alone.
     */
    private fun swapInfraFiles(shadowDir: File, to: PaperTemplate) {
        for (template in PaperTemplate.entries) {
            if (template == to) continue
            for (file in template.manuscriptFiles) {
                if (file !in infraFiles) continue
                File(shadowDir, file).delete()
            }
        }
        for (file in to.manuscriptFiles) {
            if (file !in infraFiles) continue
            templateResourceBytes(to.id, file)?.let { File(shadowDir, file).writeBytes(it) }
        }
    }

    private fun templateResourceBytes(templateId: String, file: String): ByteArray? = runCatching {
        TemplateMigrationService::class.java.getResourceAsStream("/templates/$templateId/$file")?.readBytes()
    }.getOrNull()

    /**
     * Runs Claude Code headlessly against the shadow copy (`--permission-mode bypassPermissions`,
     * same validated invocation shape as `ClaudeAgentIntegrationTest`), pointed only at the shadow
     * directory so the real manuscript is never at risk regardless of what it edits.
     */
    private fun reconcileWithClaude(shadowDir: File, toTemplate: PaperTemplate, indicator: ProgressIndicator): String {
        if (toTemplate == PaperTemplate.PLAIN) {
            return "Target is the plain template (no venue conventions) — nothing for Claude Code to reconcile."
        }

        val cliPath = AcadusSettings.getInstance().state.claudeCliExecutablePath
        val skill = templateResourceBytes(toTemplate.id, "SKILL.md")?.toString(Charsets.UTF_8).orEmpty()
        val referenceMainTex = templateResourceBytes(toTemplate.id, "main.tex")?.toString(Charsets.UTF_8).orEmpty()

        val prompt = buildString {
            appendLine("This LaTeX manuscript is being migrated to the ${toTemplate.displayName} template.")
            appendLine("main.tex (in the current directory) is the root document. It may \\input or \\include")
            appendLine("other .tex files in this directory or its subdirectories (e.g. one file per section) —")
            appendLine("check for those and reconcile them too wherever the new venue's conventions apply to")
            appendLine("their content, not just main.tex.")
            appendLine("The venue's class/style files in this directory have already been swapped in.")
            appendLine("Reconcile the manuscript against the venue's conventions below, making the MINIMUM")
            appendLine("changes necessary for compliance. Preserve all real author-written content exactly:")
            appendLine("title, author names/affiliations if present, abstract, section text, tables, figures,")
            appendLine("and citations. Only adjust what the new venue actually requires: preamble/class")
            appendLine("options, caption placement, class-specific author/affiliation macros, the")
            appendLine("anonymization mechanism, and bibliography style commands. Reply with a short")
            appendLine("plain-text summary of what you changed and why.")
            appendLine()
            appendLine("=== New venue's style-adherence rules ===")
            appendLine(skill)
            appendLine()
            appendLine("=== New venue's reference main.tex skeleton (for structure only, not content) ===")
            appendLine(referenceMainTex)
        }

        return try {
            val cmd = ClaudeCli.buildCommand(
                cliPath = cliPath,
                prompt = prompt,
                workDirectory = shadowDir.absolutePath,
                permissionMode = "bypassPermissions"
            )
            val output = CapturingProcessHandler(cmd).runProcessWithProgressIndicator(indicator, claudeTimeoutMs, true)
            if (output.isTimeout) return "Claude Code timed out after ${claudeTimeoutMs}ms — main.tex may be partially reconciled. Review the diff carefully."
            val envelope = ClaudeCli.parse(output)
                ?: return "Claude Code did not return a parseable result (exit ${output.exitCode}): ${output.stderr.ifBlank { output.stdout }}"
            envelope.result.ifBlank { "Claude Code finished with no summary text." }
        } catch (e: Exception) {
            "Claude Code invocation failed: ${e.message}"
        }
    }

    /**
     * Splits [MigrationPreview.changes] into venue infrastructure files (always applied
     * automatically — a deterministic, correct consequence of the template choice itself, not
     * something to accept per file) and content files Claude Code could have touched (`main.tex`,
     * `references.bib`, and any other manuscript file — e.g. a section split into its own `.tex`
     * file — that isn't a known template-provided file), built as [DiffCandidate]s for
     * [com.jetbrains.acadus.ui.PartialAcceptDiffPanel].
     */
    fun infraChanges(preview: MigrationPreview): List<DirDiffUtil.Change> =
        preview.changes.filter { it.path in infraFiles }

    fun contentCandidates(preview: MigrationPreview): List<DiffCandidate> =
        preview.changes.filter { it.path !in infraFiles }.map { change ->
            DiffCandidate(
                path = change.path,
                currentContent = readTextOrNull(File(preview.realManuscriptDir, change.path)),
                incomingContent = readTextOrNull(File(preview.shadowManuscriptDir, change.path))
            )
        }

    private fun readTextOrNull(file: File): String? = if (file.exists()) file.readText() else null

    /**
     * Applies the reviewed migration: venue infrastructure files unconditionally (from
     * [infraChanges]), then [contentResults] for the content files the user reviewed in
     * [com.jetbrains.acadus.ui.PartialAcceptDiffPanel] — write, delete, or leave untouched per its
     * `results()` contract.
     */
    fun applyPartial(
        baseDir: File,
        preview: MigrationPreview,
        contentResults: Map<String, String?>,
        toTemplate: PaperTemplate
    ) {
        for (change in infraChanges(preview)) {
            val real = File(preview.realManuscriptDir, change.path)
            val shadow = File(preview.shadowManuscriptDir, change.path)
            if (change is DirDiffUtil.Change.Removed) real.delete()
            else {
                real.parentFile?.mkdirs()
                shadow.copyTo(real, overwrite = true)
            }
        }

        for ((path, content) in contentResults) {
            val real = File(preview.realManuscriptDir, path)
            if (content == null) {
                real.delete()
            } else if (!real.exists() || real.readText() != content) {
                real.parentFile?.mkdirs()
                real.writeText(content)
            }
        }

        swapStyleSkillAndClaudeSnippet(baseDir, toTemplate)

        AcadusProjectSettings.getInstance(project).state.paperTemplate = toTemplate.id

        discardMigration(preview)

        // Recursive refresh: a plain shallow refresh of baseDir wouldn't pick up files added,
        // removed, or rewritten deeper inside the manuscript subtree.
        VfsUtil.markDirtyAndRefresh(false, true, true, preview.realManuscriptDir)
        project.service<LaTeXPdfSyncService>().compileNow()
    }

    /** Discards a preview without touching the real manuscript. */
    fun discardMigration(preview: MigrationPreview) {
        preview.shadowManuscriptDir.parentFile?.deleteRecursively()
    }

    /**
     * Deliberately does not trust [from] alone to know what to clean up: [AcadusProjectSettings]'s
     * `paperTemplate` defaults to "plain" and was never backfilled for projects scaffolded before
     * that field existed, so a stale/never-set "from" would otherwise leave a mismatched skill and
     * CLAUDE.md snippet behind forever. Instead, this scans disk for *any* bundled template's style
     * skill/snippet other than the new one and removes it — self-healing regardless of what the
     * persisted "from" claims, and still correct in the normal case where it happens to be right.
     */
    private fun swapStyleSkillAndClaudeSnippet(baseDir: File, to: PaperTemplate) {
        File(baseDir, ".claude/skills").listFiles { f -> f.isDirectory && f.name.startsWith("style-") && f.name != "style-${to.id}" }
            ?.forEach { it.deleteRecursively() }
        if (to != PaperTemplate.PLAIN) {
            templateResourceBytes(to.id, "SKILL.md")?.let { bytes ->
                val f = File(baseDir, ".claude/skills/style-${to.id}/SKILL.md")
                f.parentFile.mkdirs()
                f.writeBytes(bytes)
            }
        }

        val claudeMd = File(baseDir, "CLAUDE.md")
        if (!claudeMd.exists() && to == PaperTemplate.PLAIN) return // nothing on disk to clean, nothing to add
        var text = if (claudeMd.exists()) claudeMd.readText() else ""

        // Strip every OTHER bundled template's snippet (not just [from]) for the same
        // drift-tolerance reason as the skill scan above. Only an exact, byte-for-byte match is
        // removed — never guess at a partial/hand-edited one; if it doesn't match, leave it in
        // place and the new snippet is appended alongside it for the user to tidy up by hand.
        for (candidate in PaperTemplate.entries) {
            if (candidate == to || candidate == PaperTemplate.PLAIN) continue
            val snippet = templateResourceBytes(candidate.id, "claude-md-snippet.md")?.toString(Charsets.UTF_8)?.trim()
            if (!snippet.isNullOrBlank() && text.contains(snippet)) {
                text = text.replace("\n$snippet", "").replace(snippet, "")
            }
        }
        if (to != PaperTemplate.PLAIN) {
            val newSnippet = templateResourceBytes(to.id, "claude-md-snippet.md")?.toString(Charsets.UTF_8)?.trim()
            if (!newSnippet.isNullOrBlank() && !text.contains(newSnippet)) {
                text = text.trimEnd() + "\n\n" + newSnippet + "\n"
            }
        }
        claudeMd.parentFile?.mkdirs()
        claudeMd.writeText(text)
    }
}
