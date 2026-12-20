package com.jetbrains.acadus.adapters

import com.jetbrains.acadus.engine.runformat.hashFile
import java.io.File
import java.nio.file.Files
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

/**
 * Reads the state of the git repository around a path with the `git` command. A run record takes
 * its commit and dirty flag from here and not from the IDE's change list, which lags behind files a
 * script has just written.
 */
object GitHead {

    /** A full object id as acadus-kb accepts it: 40 hex characters, or 64 in a SHA-256 repository, lower case. */
    val FULL_COMMIT = Regex("^([0-9a-f]{40}|[0-9a-f]{64})$")

    /** [id] trimmed and lower-cased when it is a full object id, else null (an abbreviated id is not accepted). */
    fun normalize(id: String?): String? = id?.trim()?.lowercase()?.takeIf { FULL_COMMIT.matches(it) }

    /**
     * [inGit] is false outside any work tree; [commit] is null before the first commit; [root] is the
     * repository's top-level folder; [dirty] is true when a tracked file has changes, or when one
     * of the producer's own files ([inspect]'s `ownFiles`) is untracked, ignored, or changed.
     * [patchHash] is set when the tree is dirty and the patch could be computed, see [patchHash].
     */
    data class State(val inGit: Boolean, val commit: String?, val dirty: Boolean, val root: File? = null, val patchHash: String? = null)

    val NOT_IN_GIT = State(inGit = false, commit = null, dirty = false)

    /** The repository containing [path] (a file or a folder), or null. */
    fun repositoryRoot(path: File): File? {
        val dir = generateSequence(path.absoluteFile) { it.parentFile }.firstOrNull { it.isDirectory } ?: return null
        return git(dir, "rev-parse", "--show-toplevel")?.trim()?.takeIf { it.isNotEmpty() }?.let { File(it).canonicalFile }
    }

    /**
     * The state of the repository that contains [anchor] (the producer's script). [ownFiles] are the
     * producer's script and inputs, as paths relative to [ownBase] or absolute, and may include
     * glob patterns. A change to tracked files anywhere in the repository makes the tree dirty, and
     * so does an own file that git does not track, ignores, or sees changed: the run then used code
     * that no commit holds, and the state carries the hash of that code ([patchHash]).
     */
    fun inspect(anchor: File, ownFiles: List<String> = emptyList(), ownBase: File = anchor): State {
        val root = repositoryRoot(anchor) ?: return NOT_IN_GIT
        val commit = normalize(git(root, "rev-parse", "HEAD"))
        var dirty = hasLines(git(root, "status", "--porcelain=v1", "--untracked-files=no"))
        val specs = ownFiles.mapNotNull { pathspec(it, ownBase, root) }.distinct().sorted()
        var untracked = emptyList<String>()
        if (specs.isNotEmpty()) {
            val status = gitBytes(root, "status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignored", "--", *specs.toTypedArray())
            if (status != null && status.isNotEmpty()) {
                dirty = true
                untracked = untrackedPaths(root, status)
            }
        }
        val patch = if (dirty) patchHash(root, commit != null, untracked) else null
        return State(inGit = true, commit = commit, dirty = dirty, root = root, patchHash = patch)
    }

    /**
     * The hash of what a dirty run used that no commit holds: SHA-256 over the standard output of
     * `git diff --binary --full-index HEAD` (the staged and unstaged changes of tracked files; empty
     * before the first commit, when [hasHead] is false), then for each of [untracked] (paths
     * relative to [root], sorted by UTF-16 code units) that is a regular file: NUL, `untracked:`, the
     * path in UTF-8, NUL, and the file's `sha256:` hash. Null when git could not produce the diff.
     * Binary diffs depend on git's zlib output, so a hash that includes one may differ between git builds.
     */
    fun patchHash(root: File, hasHead: Boolean, untracked: List<String>): String? {
        val digest = MessageDigest.getInstance("SHA-256")
        if (hasHead) {
            val diff = gitBytes(root, "-c", "core.quotepath=false", "-c", "diff.noprefix=false", "-c", "diff.mnemonicPrefix=false",
                "-c", "diff.renames=false", "diff", "--binary", "--full-index", "--no-ext-diff", "--no-textconv", "--no-color",
                "--no-renames", "HEAD", "--") ?: return null
            digest.update(diff)
        }
        for (rel in untracked) {
            val file = File(root, rel)
            if (!file.isFile) continue
            digest.update("\u0000untracked:".toByteArray(Charsets.UTF_8))
            digest.update(rel.toByteArray(Charsets.UTF_8))
            digest.update(0)
            digest.update(hashFile(file).toByteArray(Charsets.US_ASCII))
        }
        return "sha256:" + digest.digest().joinToString("") { "%02x".format(it) }
    }

    /**
     * The untracked (`??`) and ignored (`!!`) entries of `git status --porcelain=v1 -z` output, as
     * root-relative paths sorted by UTF-16 code units. A folder git reports as a whole is expanded
     * to the files in it.
     */
    private fun untrackedPaths(root: File, status: ByteArray): List<String> {
        val entries = String(status, Charsets.UTF_8).split('\u0000')
        val files = sortedSetOf<String>()
        var i = 0
        while (i < entries.size) {
            val entry = entries[i++]
            if (entry.length < 4) continue
            val code = entry.substring(0, 2)
            val path = entry.substring(3)
            if (code[0] == 'R' || code[0] == 'C') i++   // the original path follows
            if (code != "??" && code != "!!") continue
            if (path.endsWith("/")) allFiles(File(root, path), path, files) else files.add(path)
        }
        return files.toList()
    }

    private fun allFiles(dir: File, prefix: String, into: MutableSet<String>) {
        for (child in dir.listFiles().orEmpty()) {
            val rel = prefix + child.name
            if (child.isDirectory) {
                if (!Files.isSymbolicLink(child.toPath())) allFiles(child, "$rel/", into)
            } else {
                into.add(rel)
            }
        }
    }

    private fun hasLines(output: String?): Boolean = output != null && output.isNotBlank()

    /** [path] as a pathspec relative to the repository [root], or null when it lies outside it. */
    private fun pathspec(path: String, base: File, root: File): String? {
        val isGlob = path.any { it == '*' || it == '?' || it == '[' }
        val file = (File(path).takeIf { it.isAbsolute } ?: File(base, path)).canonicalFile
        val relative = runCatching { root.canonicalFile.toPath().relativize(file.toPath()) }.getOrNull() ?: return null
        val text = relative.toString().replace('\\', '/')
        if (text.startsWith("..")) return null
        return if (isGlob) ":(glob)$text" else ":(literal)$text"
    }

    /** True when commit [ancestor] is [descendant] or one of its ancestors (`git merge-base --is-ancestor`); false for anything else, including an unknown commit or no git. */
    fun isAncestor(dir: File, ancestor: String, descendant: String): Boolean {
        if (ancestor == descendant) return true
        val key = "${dir.canonicalPath}:$ancestor:$descendant"
        return ancestorCache.getOrPut(key) { git(dir, "merge-base", "--is-ancestor", ancestor, descendant) != null }
    }

    private val ancestorCache = java.util.concurrent.ConcurrentHashMap<String, Boolean>()

    private fun git(dir: File, vararg args: String): String? = gitBytes(dir, *args)?.toString(Charsets.UTF_8)

    /**
     * Standard output of a successful `git` call as bytes, else null (not a repository, no git, a
     * timeout). Output goes to a temporary file, so the wait for the process has a timeout that
     * fires even when git stalls with its output unread. Every call is `--no-optional-locks`, since
     * the IDE may be running git on the same repository.
     */
    private fun gitBytes(dir: File, vararg args: String): ByteArray? {
        val out = File.createTempFile("acadus-git", ".out")
        return try {
            val process = ProcessBuilder(listOf("git", "--no-optional-locks") + args)
                .directory(dir)
                .redirectOutput(out)
                .redirectError(ProcessBuilder.Redirect.DISCARD)
                .start()
            if (!process.waitFor(15, TimeUnit.SECONDS)) {
                process.destroyForcibly()
                null
            } else if (process.exitValue() == 0) out.readBytes() else null
        } catch (_: Exception) {
            null
        } finally {
            out.delete()
        }
    }
}
