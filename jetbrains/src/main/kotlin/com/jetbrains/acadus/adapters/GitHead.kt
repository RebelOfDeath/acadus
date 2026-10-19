package com.jetbrains.acadus.adapters

import java.io.File
import java.util.concurrent.TimeUnit

/**
 * Reads the state of the git repository around a directory with the `git` command, for a project
 * the IDE has not mapped to a repository (the IDE's own Git integration answers for mapped ones).
 */
object GitHead {

    /** A full object id as acadus-kb accepts it: 40 hex characters, or 64 in a SHA-256 repository, lower case. */
    val FULL_COMMIT = Regex("^([0-9a-f]{40}|[0-9a-f]{64})$")

    /** [id] trimmed and lower-cased when it is a full object id, else null (an abbreviated id is not accepted). */
    fun normalize(id: String?): String? = id?.trim()?.lowercase()?.takeIf { FULL_COMMIT.matches(it) }

    /** [inGit] is false outside any work tree; [commit] is null before the first commit; [dirty] counts changes to tracked files only, as the IDE's change list does. */
    data class State(val inGit: Boolean, val commit: String?, val dirty: Boolean)

    val NOT_IN_GIT = State(inGit = false, commit = null, dirty = false)

    fun inspect(dir: File): State {
        if (!dir.isDirectory) return NOT_IN_GIT
        if (git(dir, "rev-parse", "--is-inside-work-tree")?.trim() != "true") return NOT_IN_GIT
        val commit = normalize(git(dir, "rev-parse", "HEAD"))
        val dirty = !git(dir, "status", "--porcelain", "--untracked-files=no").isNullOrBlank()
        return State(inGit = true, commit = commit, dirty = dirty)
    }

    /** Standard output of a successful `git` call, else null (not a repository, no git, a timeout). */
    private fun git(dir: File, vararg args: String): String? = try {
        val process = ProcessBuilder(listOf("git") + args)
            .directory(dir)
            .redirectErrorStream(false)
            .redirectError(ProcessBuilder.Redirect.DISCARD)
            .start()
        val out = process.inputStream.bufferedReader().readText()
        if (!process.waitFor(15, TimeUnit.SECONDS)) {
            process.destroyForcibly()
            null
        } else if (process.exitValue() == 0) out else null
    } catch (_: Exception) {
        null
    }
}
