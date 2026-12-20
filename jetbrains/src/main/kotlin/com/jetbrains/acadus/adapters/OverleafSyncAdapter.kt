package com.jetbrains.acadus.adapters

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.CapturingProcessHandler
import com.intellij.execution.process.ProcessOutput
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.diagnostic.thisLogger
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VfsUtil
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.model.ArtifactKind
import com.jetbrains.acadus.model.OverleafSyncConflict
import com.jetbrains.acadus.model.OverleafSyncResult
import com.jetbrains.acadus.settings.AcadusProjectSettings
import com.jetbrains.acadus.settings.OverleafCredentials
import java.io.File
import java.security.MessageDigest

private class OverleafSyncException(message: String) : Exception(message)

/**
 * Keeps the manuscript root in sync with an Overleaf project's git remote.
 *
 * Overleaf's remote root maps to a whole flat project, while the manuscript here is a subfolder
 * of the user's real repo (which also has code/data). So this never adds Overleaf as a second
 * remote on the main repo — it drives a hidden shadow clone under `.acadus/overleaf-shadow/`
 * (plain `git` subprocess, never registered as an IDE VCS root) and syncs by diffing/copying
 * files between that clone and the manuscript root, not by merging git histories.
 */
@Service(Service.Level.PROJECT)
open class OverleafSyncAdapter(private val project: Project) {

    open fun isConfigured(): Boolean =
        AcadusProjectSettings.getInstance(project).state.overleafRemoteUrl.isNotBlank()

    open fun pull(indicator: ProgressIndicator): OverleafSyncResult {
        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        if (ps.overleafRemoteUrl.isBlank()) {
            return OverleafSyncResult(success = false, error = "Overleaf is not connected")
        }
        val baseDir = projectBaseDir() ?: return OverleafSyncResult(success = false, error = "No project directory")
        val manuscriptDir = File(baseDir, ps.manuscriptRoot.ifBlank { "paper/" })
        val extras = extraDependencyFiles(baseDir, ps)
        val syncRoot = widenToSyncRoot(manuscriptDir, extras)
        val shadowDir = shadowCloneDir(baseDir)

        return try {
            indicator.text = "Pulling from Overleaf..."
            val entries = localSyncEntries(manuscriptDir, extras)
            val merge = mergeRemoteIntoLocal(shadowDir, syncRoot, entries, ps, indicator)
            LocalFileSystem.getInstance().refreshIoFiles(listOf(syncRoot))
            OverleafSyncResult(success = true, changedFiles = merge.changedFiles, conflicts = merge.conflicts)
        } catch (e: Exception) {
            thisLogger().warn("Overleaf pull failed", e)
            OverleafSyncResult(success = false, error = e.message)
        }
    }

    open fun push(indicator: ProgressIndicator): OverleafSyncResult {
        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        if (ps.overleafRemoteUrl.isBlank()) {
            return OverleafSyncResult(success = false, error = "Overleaf is not connected")
        }
        val baseDir = projectBaseDir() ?: return OverleafSyncResult(success = false, error = "No project directory")
        val manuscriptDir = File(baseDir, ps.manuscriptRoot.ifBlank { "paper/" })
        val extras = extraDependencyFiles(baseDir, ps)
        val syncRoot = widenToSyncRoot(manuscriptDir, extras)
        val shadowDir = shadowCloneDir(baseDir)
        val token = remoteToken(ps.overleafRemoteUrl)

        repeat(MAX_PUSH_ATTEMPTS) { attempt ->
            try {
                indicator.text = if (attempt == 0) "Pushing to Overleaf..." else "Retrying push (a collaborator pushed first)..."
                // Bring in any pure remote-side changes first: pushing blind could otherwise silently
                // clobber a collaborator's Overleaf-only edit that was never pulled locally.
                val merge = mergeRemoteIntoLocal(shadowDir, syncRoot, localSyncEntries(manuscriptDir, extras), ps, indicator)
                LocalFileSystem.getInstance().refreshIoFiles(listOf(syncRoot))
                if (merge.conflicts.isNotEmpty()) {
                    return OverleafSyncResult(success = true, changedFiles = merge.changedFiles, conflicts = merge.conflicts)
                }

                // Re-scan: the merge above may have just written remote-only changes onto disk
                // (new/updated files under syncRoot), so mirror the post-merge state, not the
                // pre-merge one.
                copyEntriesToShadow(syncRoot, localSyncEntries(manuscriptDir, extraDependencyFiles(baseDir, ps)), shadowDir)
                runGit(shadowDir, indicator, "add", "-A")
                val status = runGit(shadowDir, indicator, "status", "--porcelain").stdout
                if (status.isBlank()) {
                    return OverleafSyncResult(success = true, changedFiles = merge.changedFiles)
                }
                val changedByPush = status.lines().filter { it.isNotBlank() }.map { it.trim().substringAfter(' ').trim() }
                runGit(shadowDir, indicator, "-c", "user.email=acadus@local", "-c", "user.name=Acadus", "commit", "-m", "Acadus sync")
                runGit(shadowDir, indicator, "push", ps.overleafRemoteUrl, "HEAD:main", token = token)
                ps.overleafLastSyncedCommit = runGit(shadowDir, indicator, "rev-parse", "HEAD").stdout.trim()
                return OverleafSyncResult(success = true, changedFiles = (merge.changedFiles + changedByPush).distinct())
            } catch (e: OverleafSyncException) {
                // Someone else's push landed between our fetch/merge and our own push, so our
                // shadow clone's "main" tip is already stale by the time we tried to push it.
                // Re-running from the top re-fetches and re-merges against the new remote tip,
                // which resolves cleanly unless there's an actual content conflict — in which
                // case the merge step above will surface it through the normal conflict-review
                // path instead of this catch block.
                if (isRejectedNonFastForwardPush(e) && attempt < MAX_PUSH_ATTEMPTS - 1) {
                    thisLogger().info("Overleaf push rejected (non-fast-forward), retrying: ${e.message}")
                    return@repeat
                }
                thisLogger().warn("Overleaf push failed", e)
                val message = if (isRejectedNonFastForwardPush(e)) {
                    "A collaborator pushed to Overleaf while this push was in progress, and retrying " +
                        "didn't resolve it. Please try Push again."
                } else e.message
                return OverleafSyncResult(success = false, error = message)
            } catch (e: Exception) {
                thisLogger().warn("Overleaf push failed", e)
                return OverleafSyncResult(success = false, error = e.message)
            }
        }
        return OverleafSyncResult(
            success = false,
            error = "A collaborator kept pushing to Overleaf while this push was retrying. Please try Push again."
        )
    }

    private fun isRejectedNonFastForwardPush(e: OverleafSyncException): Boolean {
        val message = e.message ?: return false
        if (!message.startsWith("git push")) return false
        return message.contains("non-fast-forward") ||
            message.contains("[rejected]") ||
            message.contains("failed to push some refs")
    }

    /**
     * Resolves the directory that mirrors the Overleaf project's root exactly. Usually that's
     * just the manuscript root, but when the manuscript also depends on files outside it — the
     * generated values file or figure artifacts living at the project root, the common `paper/`
     * subdirectory layout documented in acadus.sty — the root widens to their common ancestor so
     * that `../`-relative references inside the manuscript still resolve once pushed to Overleaf.
     * Callers that need this same root for path mapping (e.g. conflict resolution) should use
     * this rather than re-deriving it, so they stay in agreement.
     */
    open fun syncRootDir(): File? {
        val baseDir = projectBaseDir() ?: return null
        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        val manuscriptDir = File(baseDir, ps.manuscriptRoot.ifBlank { "paper/" })
        return widenToSyncRoot(manuscriptDir, extraDependencyFiles(baseDir, ps))
    }

    /**
     * Writes reviewed conflict resolutions under [syncRootDir]: a path mapped to content is
     * written, a path mapped to null is deleted. Nothing records the resolution itself, since a
     * pull already advanced the sync base: the next push simply sends whatever is on disk.
     * Paths that would escape the sync root are ignored and returned.
     */
    fun applyConflictResolutions(results: Map<String, String?>): List<String> {
        val syncRoot = syncRootDir() ?: return results.keys.toList()
        val rootPath = syncRoot.canonicalFile.toPath()
        val rejected = mutableListOf<String>()
        for ((path, content) in results) {
            val target = File(syncRoot, path)
            if (!target.canonicalFile.toPath().startsWith(rootPath)) {
                rejected += path
                continue
            }
            if (content == null) target.delete()
            else {
                target.parentFile?.mkdirs()
                target.writeText(content)
            }
        }
        VfsUtil.markDirtyAndRefresh(false, true, true, syncRoot)
        return rejected
    }

    /** Appends the shadow clone path to .gitignore so it never lands in the user's real repo. */
    fun ensureShadowIgnored() {
        val baseDir = projectBaseDir() ?: return
        val entry = ".acadus/overleaf-shadow/"
        val gitignore = File(baseDir, ".gitignore")
        val existing = if (gitignore.exists()) gitignore.readText() else ""
        if (existing.contains(entry)) return
        gitignore.writeText(if (existing.isBlank()) "$entry\n" else "$existing\n$entry\n")
        LocalFileSystem.getInstance().refreshIoFiles(listOf(gitignore))
    }

    private data class MergeOutcome(val changedFiles: List<String>, val conflicts: List<OverleafSyncConflict>)

    /** Fetches the Overleaf remote and applies non-conflicting remote-side changes onto [syncRoot]. */
    private fun mergeRemoteIntoLocal(
        shadowDir: File,
        syncRoot: File,
        localEntries: List<File>,
        ps: AcadusProjectSettings.State,
        indicator: ProgressIndicator
    ): MergeOutcome {
        ensureShadowRepo(shadowDir, indicator)
        runGit(
            shadowDir, indicator, "fetch", ps.overleafRemoteUrl, "main:refs/remotes/origin/main", "--force",
            token = remoteToken(ps.overleafRemoteUrl)
        )

        val lastSynced = ps.overleafLastSyncedCommit.ifBlank { null }
        val baseSnapshot = lastSynced
            ?.let { runCatching { snapshotAtCommit(shadowDir, it, indicator) }.getOrDefault(emptyMap()) }
            ?: emptyMap()

        runGit(shadowDir, indicator, "checkout", "-B", "main", "origin/main")

        val remoteSnapshot = snapshotOfDir(shadowDir)
        val localSnapshot = snapshotOfEntries(syncRoot, localEntries)

        val changedFiles = mutableListOf<String>()
        val conflicts = mutableListOf<OverleafSyncConflict>()

        for (rel in remoteSnapshot.keys + localSnapshot.keys) {
            val baseHash = baseSnapshot[rel]
            val localHash = localSnapshot[rel]
            val remoteHash = remoteSnapshot[rel]
            if (remoteHash == localHash) continue // already in sync

            val localChanged = localHash != baseHash
            val remoteChanged = remoteHash != baseHash

            when {
                localChanged && remoteChanged -> conflicts.add(
                    OverleafSyncConflict(
                        path = rel,
                        localContent = readTextOrNull(File(syncRoot, rel)),
                        remoteContent = readTextOrNull(File(shadowDir, rel))
                    )
                )
                remoteChanged -> {
                    applyRemoteFile(syncRoot, shadowDir, rel)
                    changedFiles.add(rel)
                }
                else -> Unit // local-only change; nothing to do here, it'll go out on the next push
            }
        }

        // Always advance the sync base to the remote HEAD we just fetched, even if some files are
        // still conflicted. Per-file resolution isn't tracked separately from this base: a "keep
        // local" choice (or a dismissed dialog) has no explicit follow-up, it relies on next
        // round's diff seeing that file as a plain local-only change against the new base rather
        // than re-flagging the same conflict forever. Leaving this gated on `conflicts.isEmpty()`
        // was the bug — one lingering conflict pinned the base and reproduced itself indefinitely.
        ps.overleafLastSyncedCommit = runGit(shadowDir, indicator, "rev-parse", "HEAD").stdout.trim()

        return MergeOutcome(changedFiles, conflicts)
    }

    private fun ensureShadowRepo(shadowDir: File, indicator: ProgressIndicator) {
        if (File(shadowDir, ".git").exists()) return
        shadowDir.mkdirs()
        runGit(shadowDir, indicator, "init")
    }

    private fun applyRemoteFile(syncRoot: File, shadowDir: File, rel: String) {
        val src = File(shadowDir, rel)
        val dst = File(syncRoot, rel)
        if (src.exists()) {
            dst.parentFile?.mkdirs()
            src.copyTo(dst, overwrite = true)
        } else {
            dst.delete()
        }
    }

    private fun snapshotOfDir(dir: File): Map<String, String> {
        if (!dir.exists()) return emptyMap()
        return dir.walkTopDown()
            .onEnter { it.name != ".git" }
            .filter { it.isFile }
            .associate { f -> f.relativeTo(dir).path.replace(File.separatorChar, '/') to sha256(f.readBytes()) }
    }

    private fun snapshotOfEntries(syncRoot: File, entries: List<File>): Map<String, String> =
        entries.associate { f -> f.relativeTo(syncRoot).path.replace(File.separatorChar, '/') to sha256(f.readBytes()) }

    /** Mirrors [entries] (paths relative to [syncRoot]) into [shadowDir], deleting anything else already there. */
    private fun copyEntriesToShadow(syncRoot: File, entries: List<File>, shadowDir: File) {
        shadowDir.mkdirs()
        val relSet = entries.mapTo(mutableSetOf()) { it.relativeTo(syncRoot).path.replace(File.separatorChar, '/') }
        shadowDir.walkTopDown().onEnter { it.name != ".git" }.filter { it.isFile }.forEach { existing ->
            val rel = existing.relativeTo(shadowDir).path.replace(File.separatorChar, '/')
            if (rel !in relSet) existing.delete()
        }
        for (f in entries) {
            val dst = File(shadowDir, f.relativeTo(syncRoot).path)
            dst.parentFile?.mkdirs()
            f.copyTo(dst, overwrite = true)
        }
    }

    /** The manuscript's own files (build artifacts filtered out) plus the resolved [extras], as a flat file list. */
    private fun localSyncEntries(manuscriptDir: File, extras: List<File>): List<File> {
        val fromManuscript = if (manuscriptDir.exists()) {
            manuscriptDir.walkTopDown()
                .onEnter { it.name != ".git" }
                .filter { it.isFile && !isBuildArtifact(it) }
                .toList()
        } else emptyList()
        return (fromManuscript + extras).distinct()
    }

    /**
     * The generated values file and figure artifacts the manuscript depends on, resolved to
     * absolute files, restricted to ones that actually exist on disk and aren't already inside
     * [manuscriptDir] (those are already covered by the plain manuscript walk).
     */
    private fun extraDependencyFiles(baseDir: File, ps: AcadusProjectSettings.State): List<File> {
        val manuscriptDir = File(baseDir, ps.manuscriptRoot.ifBlank { "paper/" })
        val files = mutableListOf<File>()

        val valuesFile = File(baseDir, AcadusProjectSettings.getInstance(project).generatedValuesPath())
        if (valuesFile.exists()) files.add(valuesFile)

        val graph = project.service<ProvenanceGraphService>().graph()
        for (producer in graph.producers) {
            for (artifact in producer.artifacts) {
                if (artifact.kind != ArtifactKind.FIGURE) continue
                val f = File(baseDir, artifact.path)
                if (f.exists()) files.add(f)
            }
        }

        return files.distinct().filterNot { isAncestorOrSelf(manuscriptDir, it) }
    }

    /** Widens [manuscriptDir] to the closest ancestor that also contains every file in [extras]. */
    private fun widenToSyncRoot(manuscriptDir: File, extras: List<File>): File =
        extras.fold(manuscriptDir) { acc, f -> commonAncestor(acc, f.parentFile ?: acc) }

    private fun commonAncestor(a: File, b: File): File {
        var cur = a
        while (!isAncestorOrSelf(cur, b)) {
            cur = cur.parentFile ?: return cur
        }
        return cur
    }

    private fun isAncestorOrSelf(ancestor: File, file: File): Boolean {
        var cur: File? = file
        while (cur != null) {
            if (cur.path == ancestor.path) return true
            cur = cur.parentFile
        }
        return false
    }

    // LaTeX compiler byproducts: Overleaf recompiles the manuscript itself, so shipping these
    // just bloats every commit and can spuriously conflict with Overleaf's own copy. A `.pdf`
    // only counts as a byproduct when a same-named `.tex` sits next to it (pdflatex's own output
    // naming convention) — an embedded figure PDF with no matching `.tex` sibling is left alone.
    private val buildArtifactSuffixes = listOf(
        ".aux", ".log", ".fls", ".fdb_latexmk", ".out", ".toc", ".lof", ".lot",
        ".bbl", ".blg", ".bcf", ".run.xml", ".nav", ".snm", ".vrb", ".synctex.gz"
    )

    private fun isBuildArtifact(file: File): Boolean {
        val lower = file.name.lowercase()
        if (buildArtifactSuffixes.any { lower.endsWith(it) }) return true
        if (lower.endsWith(".pdf")) {
            return File(file.parentFile, file.nameWithoutExtension + ".tex").exists()
        }
        return false
    }

    // git show's text decoding may not round-trip binary bytes exactly; acceptable since Acadus
    // manuscript sync only targets LaTeX source (see CLAUDE.md: "Format support: LaTeX only").
    // A hash mismatch here at worst produces a spurious apply/conflict, never data loss: the
    // actual file transfer always copies real bytes from the shadow clone's working tree.
    private fun snapshotAtCommit(shadowDir: File, commit: String, indicator: ProgressIndicator): Map<String, String> {
        val paths = runGit(shadowDir, indicator, "ls-tree", "-r", "--name-only", commit).stdout
            .lines().filter { it.isNotBlank() }
        return paths.associateWith { path ->
            sha256(runGit(shadowDir, indicator, "show", "$commit:$path").stdout.toByteArray())
        }
    }

    private fun readTextOrNull(file: File): String? = if (file.exists()) file.readText() else null

    private fun remoteToken(remoteUrl: String): String? =
        if (remoteUrl.startsWith("https://")) OverleafCredentials.resolveToken(remoteUrl) else null

    protected open fun projectBaseDir(): File? = project.guessProjectDir()?.let { File(it.path) }

    private fun shadowCloneDir(baseDir: File): File = File(baseDir, ".acadus/overleaf-shadow")

    private fun sha256(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    /**
     * A non-null [token] authenticates a fetch/push against the Overleaf remote. It never goes into
     * the URL or argv, where it would be visible in `ps` and end up in the failure message below,
     * which is logged and shown in the error dialog. See [credentialHelperArgs] for how git gets it.
     */
    protected open fun runGit(
        workDir: File,
        indicator: ProgressIndicator,
        vararg args: String,
        token: String? = null
    ): ProcessOutput {
        val authArgs = if (token != null) credentialHelperArgs() else emptyList()
        val cmd = GeneralCommandLine(listOf("git") + authArgs + args.toList()).withWorkDirectory(workDir)
        if (token != null) cmd.withEnvironment(TOKEN_ENV, token)
        val output = CapturingProcessHandler(cmd).runProcessWithProgressIndicator(indicator, GIT_TIMEOUT_MS, true)
        if (output.exitCode != 0) {
            val detail = output.stderr.ifBlank { output.stdout }
            throw OverleafSyncException(redactUserInfo("git ${args.joinToString(" ")} failed: $detail"))
        }
        return output
    }

    companion object {
        private const val GIT_TIMEOUT_MS = 60_000
        private const val MAX_PUSH_ATTEMPTS = 3
        internal const val TOKEN_ENV = "ACADUS_OVERLEAF_TOKEN"

        /**
         * An inline credential helper that answers git's `get` request with the token from
         * [TOKEN_ENV] in the child's environment. The empty `credential.helper=` first clears any
         * user-configured helpers, so a stale keychain entry for git.overleaf.com can't shadow the
         * token from Settings.
         */
        internal fun credentialHelperArgs(): List<String> = listOf(
            "-c", "credential.helper=",
            "-c", "credential.helper=!f() { test \"\$1\" = get && printf 'username=git\\npassword=%s\\n' \"\$$TOKEN_ENV\"; }; f"
        )

        // A remote URL stored before URL normalization existed may still carry `user:token@`.
        private val userInfo = Regex("""(\w+://)[^/@\s]+@""")

        internal fun redactUserInfo(text: String): String = userInfo.replace(text, "$1")
    }
}
