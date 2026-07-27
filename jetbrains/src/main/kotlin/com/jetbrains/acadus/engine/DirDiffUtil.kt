package com.jetbrains.acadus.engine

import java.io.File
import java.security.MessageDigest

/**
 * Hash-based file-tree comparison shared by any feature that needs to know what changed between
 * two directory snapshots (paths are relative, so the two trees don't need to live at the same
 * absolute location). Used by template migration; [OverleafSyncAdapter][com.jetbrains.acadus.adapters.OverleafSyncAdapter]
 * has its own private equivalent today (`snapshotOfDir`/`sha256`) predating this — a future pass
 * could have it delegate here too instead of carrying a second copy.
 */
object DirDiffUtil {

    sealed class Change {
        abstract val path: String
        data class Added(override val path: String) : Change()
        data class Removed(override val path: String) : Change()
        data class Modified(override val path: String) : Change()
    }

    fun snapshot(dir: File, exclude: Set<String> = setOf(".git")): Map<String, String> {
        if (!dir.exists()) return emptyMap()
        return dir.walkTopDown()
            .onEnter { it.name !in exclude }
            .filter { it.isFile }
            .associate { f -> f.relativeTo(dir).path.replace(File.separatorChar, '/') to sha256(f.readBytes()) }
    }

    /** Diffs two snapshots taken with [snapshot]. Order is stable (sorted by path). */
    fun diff(before: Map<String, String>, after: Map<String, String>): List<Change> {
        val changes = mutableListOf<Change>()
        for (path in before.keys + after.keys) {
            val b = before[path]
            val a = after[path]
            when {
                b == a -> Unit
                b == null -> changes.add(Change.Added(path))
                a == null -> changes.add(Change.Removed(path))
                else -> changes.add(Change.Modified(path))
            }
        }
        return changes.sortedBy { it.path }
    }

    fun sha256(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
}
