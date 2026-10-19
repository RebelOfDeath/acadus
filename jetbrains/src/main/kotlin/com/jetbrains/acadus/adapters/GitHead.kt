package com.jetbrains.acadus.adapters

import java.io.File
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
     */
    data class State(val inGit: Boolean, val commit: String?, val dirty: Boolean, val root: File? = null)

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
     * that no commit holds.
     */
    fun inspect(anchor: File, ownFiles: List<String> = emptyList(), ownBase: File = anchor): State {
        val root = repositoryRoot(anchor) ?: return NOT_IN_GIT
        val commit = normalize(git(root, "rev-parse", "HEAD"))
        var dirty = hasLines(git(root, "status", "--porcelain=v1", "--untracked-files=no"))
        if (!dirty) {
            val specs = ownFiles.mapNotNull { pathspec(it, ownBase, root) }.distinct()
            if (specs.isNotEmpty()) {
                dirty = hasLines(git(root, "status", "--porcelain=v1", "--untracked-files=all", "--ignored", "--", *specs.toTypedArray()))
            }
        }
        return State(inGit = true, commit = commit, dirty = dirty, root = root)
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

    /**
     * Standard output of a successful `git` call, else null (not a repository, no git, a timeout).
     * Output goes to a temporary file, so the wait for the process has a timeout that fires even when
     * git stalls with its output unread. Every call is `--no-optional-locks`, since the IDE may be
     * running git on the same repository.
     */
    private fun git(dir: File, vararg args: String): String? {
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
            } else if (process.exitValue() == 0) out.readText() else null
        } catch (_: Exception) {
            null
        } finally {
            out.delete()
        }
    }
}
