package io.acadus.adapters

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
import io.acadus.engine.ensureGitignoreEntry
import io.acadus.engine.ProvenanceGraphService
import io.acadus.model.ArtifactKind
import io.acadus.model.OverleafSyncConflict
import io.acadus.model.OverleafSyncResult
import io.acadus.settings.AcadusProjectSettings
import io.acadus.settings.OverleafCredentials
import java.io.File
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.CodingErrorAction
import java.security.MessageDigest

private class OverleafSyncException(message: String) : Exception(message)

/**
 * Keeps the manuscript root in sync with an Overleaf project's git remote.
 *
 * Overleaf's remote root maps to a whole flat project, while the manuscript here is a subfolder
 * of the user's real repo (which also has code/data). So this never adds Overleaf as a second
 * remote on the main repo; it drives a hidden shadow clone under `.acadus/overleaf-shadow/`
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
            val merge = mergeRemoteIntoLocal(shadowDir, baseDir, manuscriptDir, syncRoot, entries, ps, indicator)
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
                val merge = mergeRemoteIntoLocal(
                    shadowDir, baseDir, manuscriptDir, syncRoot, localSyncEntries(manuscriptDir, extras), ps, indicator
                )
                LocalFileSystem.getInstance().refreshIoFiles(listOf(syncRoot))
                if (merge.conflicts.isNotEmpty()) {
                    return OverleafSyncResult(success = true, changedFiles = merge.changedFiles, conflicts = merge.conflicts)
                }

                // Re-scan: the merge above may have just written remote-only changes onto disk
                // (new/updated files under syncRoot), so mirror the post-merge state, not the
                // pre-merge one.
                val scanned = localSyncEntries(manuscriptDir, extraDependencyFiles(baseDir, ps))
                val pulled = existingRemoteEntries(syncRoot, manuscriptDir, snapshotOfDir(shadowDir).keys)
                copyEntriesToShadow(syncRoot, (scanned + pulled).distinct(), shadowDir)
                runGit(shadowDir, indicator, "add", "-A")
                val status = runGit(shadowDir, indicator, "status", "--porcelain").stdout
                if (status.isBlank()) {
                    return OverleafSyncResult(success = true, changedFiles = merge.changedFiles)
                }
                val changedByPush = status.lines().filter { it.isNotBlank() }.map { it.trim().substringAfter(' ').trim() }
                runGit(shadowDir, indicator, "-c", "user.email=acadus@local", "-c", "user.name=Acadus", "commit", "-m", "Acadus sync")
                runGit(shadowDir, indicator, "push", ps.overleafRemoteUrl, "HEAD:main", token = token)
                recordBase(shadowDir, baseDir, syncRoot, ps, runGit(shadowDir, indicator, "rev-parse", "HEAD").stdout.trim())
                return OverleafSyncResult(success = true, changedFiles = (merge.changedFiles + changedByPush).distinct())
            } catch (e: OverleafSyncException) {
                // Someone else's push landed between our fetch/merge and our own push, so our
                // shadow clone's "main" tip is already stale by the time we tried to push it.
                // Re-running from the top re-fetches and re-merges against the new remote tip,
                // which resolves cleanly unless there's an actual content conflict; in which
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
     * just the manuscript root, but when the manuscript also depends on files outside it; the
     * generated values file or figure artifacts living at the project root, the common `paper/`
     * subdirectory layout documented in acadus.sty; the root widens to their common ancestor so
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
        val applied = mutableListOf<String>()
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
            applied += path
        }
        closeBinaryHolds(syncRoot, applied)
        VfsUtil.markDirtyAndRefresh(false, true, true, syncRoot)
        return rejected
    }

    /** A path written or deleted by a resolution is no longer an open binary conflict. */
    private fun closeBinaryHolds(syncRoot: File, paths: List<String>) {
        val baseDir = projectBaseDir() ?: return
        val shadowDir = shadowCloneDir(baseDir)
        if (!File(shadowDir, ".git").exists()) return
        val held = readBinaryHolds(shadowDir)
        for (path in paths) {
            if (path !in held) continue
            held[path]?.let { File(syncRoot, it).delete() }
            held.remove(path)
        }
        writeBinaryHolds(shadowDir, held)
    }

    /**
     * Resolves binary conflicts as a whole file: `true` replaces the local file with the Overleaf bytes
     * saved at the conflict ([OverleafSyncConflict.remoteCopy]), `false` keeps the local file. Either way
     * the saved copy is removed and the conflict is closed, so the next push may send the file. A path
     * that is not an open binary conflict, or that leaves the sync root, is refused and returned.
     */
    fun resolveBinaryConflicts(takeOverleaf: Map<String, Boolean>): List<String> {
        val baseDir = projectBaseDir()
        val syncRoot = syncRootDir()
        if (baseDir == null || syncRoot == null) return takeOverleaf.keys.toList()
        val shadowDir = shadowCloneDir(baseDir)
        val held = readBinaryHolds(shadowDir)
        val rootPath = syncRoot.canonicalFile.toPath()
        val rejected = mutableListOf<String>()
        for ((path, take) in takeOverleaf) {
            val target = File(syncRoot, path)
            if (path !in held || !target.canonicalFile.toPath().startsWith(rootPath)) {
                rejected += path
                continue
            }
            val copy = held[path]?.let { File(syncRoot, it) }
            if (take) {
                if (copy != null && copy.isFile) {
                    target.parentFile?.mkdirs()
                    copy.copyTo(target, overwrite = true)
                } else {
                    target.delete()
                }
            }
            copy?.delete()
            held.remove(path)
        }
        writeBinaryHolds(shadowDir, held)
        VfsUtil.markDirtyAndRefresh(false, true, true, syncRoot)
        return rejected
    }

    /** Appends the shadow clone path to .gitignore so it never lands in the user's real repo. */
    fun ensureShadowIgnored() {
        val baseDir = projectBaseDir() ?: return
        ensureGitignoreEntry(baseDir, ".acadus/overleaf-shadow/")
    }

    private data class MergeOutcome(val changedFiles: List<String>, val conflicts: List<OverleafSyncConflict>)

    /** Fetches the Overleaf remote and applies non-conflicting remote-side changes onto [syncRoot]. */
    private fun mergeRemoteIntoLocal(
        shadowDir: File,
        baseDir: File,
        manuscriptDir: File,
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

        // The base lists paths relative to the sync root it was made with. When the root moved (it widens
        // when a values file or a figure appears outside the manuscript folder) those paths mean other
        // files, and a file that was never written under the new root would look deleted locally and be
        // deleted on Overleaf by the next push. With no base nothing is ever deleted: a difference is
        // a conflict or a plain copy.
        val rootMoved = syncRootMoved(shadowDir, baseDir, syncRoot)
        val lastSynced = ps.overleafLastSyncedCommit.ifBlank { null }?.takeUnless { rootMoved }
        val baseBlobs = lastSynced
            ?.let { runCatching { blobsAtCommit(shadowDir, it, indicator) }.getOrDefault(emptyMap()) }
            ?: emptyMap()

        runGit(shadowDir, indicator, "checkout", "-B", "main", "origin/main")

        val remoteSnapshot = snapshotOfDir(shadowDir)
        // A file of the Overleaf project outside the manuscript folder (the sync root is wider) belongs to
        // the sync set once it exists locally; otherwise a pulled README.txt looks deleted.
        val entries = (localEntries + existingRemoteEntries(syncRoot, manuscriptDir, remoteSnapshot.keys)).distinct()
        val localSnapshot = snapshotOfEntries(syncRoot, entries)
        val baseSnapshot = baseSnapshot(shadowDir, syncRoot, baseBlobs, remoteSnapshot, localSnapshot)
        val held = readBinaryHolds(shadowDir)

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
                localChanged && remoteChanged -> {
                    val localFile = File(syncRoot, rel)
                    val remoteFile = File(shadowDir, rel)
                    val localBytes = if (localFile.isFile) localFile.readBytes() else null
                    val remoteBytes = if (remoteFile.isFile) remoteFile.readBytes() else null
                    if ((localBytes != null && looksBinary(rel, localBytes)) || (remoteBytes != null && looksBinary(rel, remoteBytes))) {
                        // Never decode a binary file as text. Keep the local bytes and save the Overleaf bytes beside
                        // them; the conflict stays open (and blocks a push) until the user decides.
                        val copy = remoteBytes?.let { saveRemoteCopy(syncRoot, rel, it, remoteSnapshot.keys) }
                        held[rel] = copy
                        conflicts.add(binaryConflict(rel, localBytes?.size?.toLong(), remoteBytes?.size?.toLong(), copy))
                    } else {
                        conflicts.add(
                            OverleafSyncConflict(
                                path = rel,
                                localContent = readTextOrNull(localFile),
                                remoteContent = readTextOrNull(remoteFile)
                            )
                        )
                    }
                }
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
        // was the bug; one lingering conflict pinned the base and reproduced itself indefinitely.
        recordBase(shadowDir, baseDir, syncRoot, ps, runGit(shadowDir, indicator, "rev-parse", "HEAD").stdout.trim())

        // A binary conflict that is still open is reported again until the user decides, and a file that
        // is in sync by now needs no decision.
        for ((rel, copy) in held.toMap()) {
            if (conflicts.any { it.path == rel }) continue
            if (remoteSnapshot[rel] == localSnapshot[rel]) {
                copy?.let { File(syncRoot, it).delete() }
                held.remove(rel)
                continue
            }
            val remoteSize = copy?.let { File(syncRoot, it) }?.takeIf { it.isFile }?.length()
            conflicts.add(binaryConflict(rel, File(syncRoot, rel).takeIf { it.isFile }?.length(), remoteSize, copy))
        }
        writeBinaryHolds(shadowDir, held)

        return MergeOutcome(changedFiles, conflicts)
    }

    private fun ensureShadowRepo(shadowDir: File, indicator: ProgressIndicator) {
        if (File(shadowDir, ".git").exists()) {
            recoverShadow(shadowDir, indicator)
            return
        }
        shadowDir.mkdirs()
        runGit(shadowDir, indicator, "init")
    }

    /**
     * Brings the shadow clone back to a clean state before a sync uses it. A push interrupted between
     * staging and commit, a killed git (stale `index.lock`) or a merge left open make every later
     * `checkout` fail. The clone only holds copies of synced files, so resetting it to its last commit and
     * deleting everything else loses nothing, and the user's own files are never touched. If git cannot do
     * it, the clone is deleted and created again; the next sync then has no base, which never deletes
     * anything and reports differences as conflicts.
     */
    private fun recoverShadow(shadowDir: File, indicator: ProgressIndicator) {
        val gitDir = File(shadowDir, ".git")
        try {
            File(gitDir, "index.lock").delete()
            val open = listOf(
                "MERGE_HEAD" to listOf("merge", "--abort"),
                "rebase-merge" to listOf("rebase", "--abort"),
                "rebase-apply" to listOf("rebase", "--abort"),
                "CHERRY_PICK_HEAD" to listOf("cherry-pick", "--abort"),
                "REVERT_HEAD" to listOf("revert", "--abort")
            )
            for ((state, args) in open) {
                val marker = File(gitDir, state)
                if (!marker.exists()) continue
                runCatching { runGit(shadowDir, indicator, *args.toTypedArray()) }
                marker.deleteRecursively()
            }
            val hasCommit = runCatching { runGit(shadowDir, indicator, "rev-parse", "--verify", "-q", "HEAD") }.isSuccess
            if (hasCommit) runGit(shadowDir, indicator, "reset", "--hard", "-q", "HEAD")
            else runGit(shadowDir, indicator, "read-tree", "--empty")
            runGit(shadowDir, indicator, "clean", "-f", "-d", "-x", "-q")
        } catch (e: OverleafSyncException) {
            thisLogger().warn("The Overleaf shadow clone could not be reset (${e.message}). Creating it again.")
            shadowDir.deleteRecursively()
            shadowDir.mkdirs()
            runGit(shadowDir, indicator, "init")
        }
    }

    /** The base commit is recorded together with the sync root it was made for. */
    private fun recordBase(shadowDir: File, baseDir: File, syncRoot: File, ps: AcadusProjectSettings.State, commit: String) {
        ps.overleafLastSyncedCommit = commit
        rootMarker(shadowDir).writeText(syncRootText(baseDir, syncRoot))
    }

    private fun rootMarker(shadowDir: File) = File(shadowDir, ".git/acadus-sync-root")

    private fun syncRootText(baseDir: File, syncRoot: File): String =
        runCatching { syncRoot.relativeTo(baseDir).path }.getOrDefault(syncRoot.path)
            .replace(File.separatorChar, '/').ifEmpty { "." }

    /** Whether the sync root differs from the one the base was made for. A base without a record counts as unchanged. */
    private fun syncRootMoved(shadowDir: File, baseDir: File, syncRoot: File): Boolean {
        val marker = rootMarker(shadowDir)
        if (!marker.isFile) return false
        return marker.readText().trim() != syncRootText(baseDir, syncRoot)
    }

    /** Files of the Overleaf project ([remoteRels]) that lie outside [manuscriptDir] and exist under [syncRoot]. */
    private fun existingRemoteEntries(syncRoot: File, manuscriptDir: File, remoteRels: Collection<String>): List<File> =
        remoteRels.map { File(syncRoot, it) }
            .filter { it.isFile && !isAncestorOrSelf(manuscriptDir, it) }

    // ---- binary conflicts (open ones are listed in the shadow clone's .git folder) ----

    private fun holdsFile(shadowDir: File) = File(shadowDir, ".git/acadus-binary-conflicts")

    /** Open binary conflicts: path to the saved Overleaf copy (null when Overleaf has no such file). */
    private fun readBinaryHolds(shadowDir: File): MutableMap<String, String?> {
        val file = holdsFile(shadowDir)
        val result = LinkedHashMap<String, String?>()
        if (!file.isFile) return result
        for (line in file.readLines().filter { it.isNotBlank() }) {
            result[line.substringBefore('\t')] = line.substringAfter('\t', "").ifEmpty { null }
        }
        return result
    }

    private fun writeBinaryHolds(shadowDir: File, holds: Map<String, String?>) {
        val file = holdsFile(shadowDir)
        if (holds.isEmpty()) file.delete()
        else file.writeText(holds.entries.joinToString("\n", postfix = "\n") { "${it.key}\t${it.value.orEmpty()}" })
    }

    private fun binaryConflict(rel: String, localSize: Long?, remoteSize: Long?, copy: String?) = OverleafSyncConflict(
        path = rel, localContent = null, remoteContent = null, binary = true,
        localSize = localSize, remoteSize = remoteSize, remoteCopy = copy
    )

    /** Saves [bytes] as `<name>.overleaf.<ext>` next to [rel] and returns its path relative to [syncRoot]. */
    private fun saveRemoteCopy(syncRoot: File, rel: String, bytes: ByteArray, remoteRels: Set<String>): String {
        var attempt = 0
        var name = overleafCopyName(rel, attempt)
        while (name in remoteRels) name = overleafCopyName(rel, ++attempt)
        File(syncRoot, name).apply {
            parentFile?.mkdirs()
            writeBytes(bytes)
        }
        return name
    }

    private fun overleafCopyName(rel: String, attempt: Int): String {
        val dir = rel.substringBeforeLast('/', "")
        val file = rel.substringAfterLast('/')
        val dot = file.lastIndexOf('.')
        val base = if (dot > 0) file.substring(0, dot) else file
        val ext = if (dot > 0) file.substring(dot) else ""
        val tag = if (attempt == 0) "overleaf" else "overleaf-${attempt + 1}"
        val name = "$base.$tag$ext"
        return if (dir.isEmpty()) name else "$dir/$name"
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
        // `.acadus/` is never synced, also when an earlier push put it on Overleaf: it is not pulled, and the
        // next push takes it off Overleaf.
        return dir.walkTopDown()
            .onEnter { it.name != ".git" && it.name != ".acadus" }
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
                // `.acadus/` holds the project's records, comments among them: co-authors on Overleaf do
                // not get them, also when the manuscript is the project folder itself.
                .onEnter { it.name != ".git" && it.name != ".acadus" }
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
    // naming convention); an embedded figure PDF with no matching `.tex` sibling is left alone.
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

    /** The files of [commit] with their git blob ids, read without decoding any file (binary files included). */
    private fun blobsAtCommit(shadowDir: File, commit: String, indicator: ProgressIndicator): Map<String, String> {
        val listing = runGit(shadowDir, indicator, "ls-tree", "-r", "-z", commit).stdout
        val blobs = LinkedHashMap<String, String>()
        val entry = Regex("^\\d+ blob ([0-9a-f]+)\\t(.*)$", RegexOption.DOT_MATCHES_ALL)
        for (line in listing.split('\u0000')) {
            val match = entry.matchEntire(line) ?: continue
            blobs[match.groupValues[2]] = match.groupValues[1]
        }
        return blobs
    }

    /**
     * The base as hashes comparable with the two sides: a base file equal to the remote or the local file
     * gets that file's hash, any other gets a hash of its own. Comparing git blob ids of the bytes is exact
     * for binary files, which a text decoding of `git show` is not.
     */
    private fun baseSnapshot(
        shadowDir: File,
        syncRoot: File,
        blobs: Map<String, String>,
        remote: Map<String, String>,
        local: Map<String, String>
    ): Map<String, String> = blobs.mapValues { (rel, blob) ->
        val remoteFile = File(shadowDir, rel)
        val localFile = File(syncRoot, rel)
        when {
            remote[rel] != null && remoteFile.isFile && gitBlobId(remoteFile.readBytes()) == blob -> remote.getValue(rel)
            local[rel] != null && localFile.isFile && gitBlobId(localFile.readBytes()) == blob -> local.getValue(rel)
            else -> "blob:$blob"
        }
    }

    private fun gitBlobId(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-1")
        digest.update("blob ${bytes.size}\u0000".toByteArray())
        return digest.digest(bytes).joinToString("") { "%02x".format(it) }
    }

    /**
     * Whether a file must not be read as text: a known binary extension, a NUL byte, or bytes that are
     * not valid UTF-8. A text round trip changes such bytes.
     */
    internal fun looksBinary(rel: String, bytes: ByteArray): Boolean {
        val dot = rel.lastIndexOf('.')
        if (dot >= 0 && rel.substring(dot).lowercase() in binaryExtensions) return true
        if (bytes.any { it == 0.toByte() }) return true
        return try {
            Charsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
                .decode(ByteBuffer.wrap(bytes))
            false
        } catch (e: CharacterCodingException) {
            true
        }
    }

    private val binaryExtensions = setOf(
        ".png", ".jpg", ".jpeg", ".gif", ".bmp", ".tif", ".tiff", ".webp", ".ico", ".heic",
        ".pdf", ".zip", ".gz", ".tgz", ".bz2", ".xz", ".7z", ".rar", ".tar",
        ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".odt", ".ods",
        ".ttf", ".otf", ".woff", ".woff2", ".mp3", ".mp4", ".mov", ".avi", ".wav", ".mkv",
        ".npy", ".npz", ".pkl", ".pickle", ".h5", ".hdf5", ".parquet", ".feather", ".pt", ".pth", ".bin",
        ".so", ".dll", ".dylib", ".exe", ".class", ".jar", ".sqlite", ".db"
    )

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
