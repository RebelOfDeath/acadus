package com.jetbrains.acadus.engine.runformat

import com.intellij.openapi.vfs.VfsUtilCore
import com.intellij.openapi.vfs.VirtualFile
import java.io.File
import java.nio.file.Files
import java.security.MessageDigest

/**
 * The files of a project as the inputs hash reads them, with paths relative to the project root
 * and `/` as the separator. [DiskTree] reads the disk and defines the rules of fingerprint
 * version 2; [VfsTree] reads the IDE's virtual file system, for a project whose root is not on
 * the local disk (the light test fixtures) and for the walk fingerprint version 1 used.
 */
interface ProjectTree {
    /** `sha256:<hex>` of the bytes of the regular file at [rel]; null for a folder or a path that does not exist. */
    fun fileHash(rel: String): String?

    /** Whether [rel] names a file or a folder. */
    fun exists(rel: String): Boolean

    /** Every regular file under the root, leaving out the names of [FileNames.ignored]. */
    fun walk(): Sequence<String>
}

object FileNames {
    private val IGNORED = setOf(".git", ".hg", ".svn", "CVS", "_svn", "__pycache__", ".DS_Store", "vssver.scc", "vssver2.scc")
    private val SUFFIXES = listOf(".pyc", ".pyo", ".rbc", ".yarb", "~")

    /** The fixed ignore list of a glob walk (the IDE's default ignore list, written out so that it does not depend on a setting). */
    fun ignored(name: String): Boolean = name in IGNORED || SUFFIXES.any { name.endsWith(it) }
}

fun sha256Hex(data: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(data).joinToString("") { "%02x".format(it) }

/** `sha256:` plus the digest of [data]. */
fun sha256Hash(data: ByteArray): String = "sha256:" + sha256Hex(data)

/** `sha256:<hex>` of the file's bytes, read in chunks. Symbolic links are followed. */
fun hashFile(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    file.inputStream().use { input ->
        val buffer = ByteArray(1 shl 16)
        while (true) {
            val n = input.read(buffer)
            if (n < 0) break
            digest.update(buffer, 0, n)
        }
    }
    return "sha256:" + digest.digest().joinToString("") { "%02x".format(it) }
}

/**
 * The project on disk. The walk does not enter symbolic links to folders. [cache] keeps file
 * hashes by path, modification time, and size, so a staleness pass over a project does not read
 * every input again.
 */
class DiskTree(private val root: File, private val cache: MutableMap<Triple<String, Long, Long>, String> = HashMap()) : ProjectTree {

    private companion object {
        const val RACY_WINDOW_MS = 2_000L
    }

    override fun fileHash(rel: String): String? {
        val file = File(root, rel)
        if (!file.isFile) return null
        val modified = file.lastModified()
        val key = Triple(file.path, modified, file.length())
        synchronized(cache) { cache[key] }?.let { return it }
        val hash = hashFile(file)
        // A file changed within the clock's resolution of the last write could change again with the
        // same time and size, so a hash that recent is not kept.
        if (System.currentTimeMillis() - modified > RACY_WINDOW_MS) synchronized(cache) { cache[key] = hash }
        return hash
    }

    override fun exists(rel: String): Boolean = File(root, rel).exists()

    override fun walk(): Sequence<String> = sequence {
        suspend fun SequenceScope<String>.visit(dir: File, prefix: String) {
            for (child in dir.listFiles().orEmpty()) {
                if (FileNames.ignored(child.name)) continue
                val rel = prefix + child.name
                if (child.isDirectory) {
                    if (!Files.isSymbolicLink(child.toPath())) visit(child, "$rel/")
                } else if (child.isFile) {
                    yield(rel)
                }
            }
        }
        visit(root, "")
    }
}

/**
 * The project in the virtual file system. With [legacyWalk] the walk is the one fingerprint
 * version 1 made: every child the IDE lists, with the IDE's own ignore setting.
 */
class VfsTree(
    private val base: VirtualFile,
    private val legacyWalk: Boolean,
    private val hashOf: (VirtualFile) -> String
) : ProjectTree {

    override fun fileHash(rel: String): String? {
        // A file written outside the IDE (a new script, one an agent just created) can be missing
        // from the VFS until its next refresh. Hashing it from disk gives the same bytes either way.
        val file = base.findFileByRelativePath(rel)
        return when {
            file != null -> if (file.isDirectory) null else hashOf(file)
            else -> File(base.path, rel).takeIf { it.isFile }?.let { hashFile(it) }
        }
    }

    override fun exists(rel: String): Boolean = base.findFileByRelativePath(rel) != null

    override fun walk(): Sequence<String> {
        val found = ArrayList<String>()
        if (legacyWalk) {
            VfsUtilCore.iterateChildrenRecursively(base, null) { vf ->
                if (!vf.isDirectory) found.add(relative(vf))
                true
            }
        } else {
            fun visit(dir: VirtualFile) {
                for (child in dir.children) {
                    if (FileNames.ignored(child.name)) continue
                    if (child.isDirectory) {
                        if (!child.`is`(com.intellij.openapi.vfs.VFileProperty.SYMLINK)) visit(child)
                    } else {
                        found.add(relative(child))
                    }
                }
            }
            visit(base)
        }
        return found.asSequence()
    }

    private fun relative(file: VirtualFile): String = VfsUtilCore.getRelativePath(file, base, '/') ?: file.name
}

/**
 * [tree] with its [walk] made once and kept, for one staleness pass (see
 * `FingerprintService.inPass`). Hashes and lookups go to [tree] unchanged.
 */
class WalkOnce(private val tree: ProjectTree) : ProjectTree by tree {
    private val walked: List<String> by lazy { tree.walk().toList() }
    override fun walk(): Sequence<String> = walked.asSequence()
}
