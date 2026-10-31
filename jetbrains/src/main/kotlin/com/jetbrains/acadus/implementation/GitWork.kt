package com.jetbrains.acadus.implementation

import java.io.File
import java.util.concurrent.TimeUnit

class GitFailure(message: String) : Exception(message)

/**
 * The git commands the implementation flow needs, run with the `git` program in [dir]. Commits
 * made here carry no trailer and no co-author line.
 */
class GitWork(private val dir: File) {

    data class Output(val code: Int, val out: String, val err: String) {
        val ok: Boolean get() = code == 0
    }

    fun run(vararg args: String): Output {
        val process = ProcessBuilder(listOf("git") + args)
            .directory(dir)
            .redirectErrorStream(false)
            .also { it.environment()["GIT_TERMINAL_PROMPT"] = "0" }
            .start()
        process.outputStream.close()
        val out = StringBuilder()
        val err = StringBuilder()
        val t1 = Thread { out.append(process.inputStream.readBytes().toString(Charsets.UTF_8)) }.apply { start() }
        val t2 = Thread { err.append(process.errorStream.readBytes().toString(Charsets.UTF_8)) }.apply { start() }
        if (!process.waitFor(120, TimeUnit.SECONDS)) {
            process.destroyForcibly()
            throw GitFailure("git ${args.joinToString(" ")} did not finish in time")
        }
        t1.join(); t2.join()
        return Output(process.exitValue(), out.toString(), err.toString())
    }

    private fun must(vararg args: String): String {
        val o = run(*args)
        if (!o.ok) throw GitFailure("git ${args.first()} failed: ${o.err.trim().ifBlank { o.out.trim() }}")
        return o.out.trim()
    }

    fun isRepository(): Boolean = run("rev-parse", "--is-inside-work-tree").let { it.ok && it.out.trim() == "true" }

    /** The full id of HEAD, or null before the first commit. */
    fun head(): String? = run("rev-parse", "--verify", "-q", "HEAD").takeIf { it.ok }?.out?.trim()?.takeIf { it.isNotEmpty() }

    fun resolve(rev: String): String? = run("rev-parse", "--verify", "-q", "$rev^{commit}").takeIf { it.ok }?.out?.trim()?.takeIf { it.isNotEmpty() }

    fun currentBranch(): String? = run("symbolic-ref", "--short", "-q", "HEAD").takeIf { it.ok }?.out?.trim()?.takeIf { it.isNotEmpty() }

    fun branchExists(name: String): Boolean = run("show-ref", "--verify", "-q", "refs/heads/$name").ok

    /** Paths with changes (tracked or untracked), from `status --porcelain`, ignoring [ignoring] prefixes. */
    fun dirtyPaths(ignoring: List<String> = emptyList()): List<String> =
        run("status", "--porcelain=v1", "--untracked-files=all").out.lines().filter { it.length > 3 }
            .map { it.substring(3).substringAfter(" -> ").trim().trim('"') }
            .filter { p -> ignoring.none { p.startsWith(it) } }

    /** Whether [path] is tracked at HEAD with exactly the content on disk. */
    fun isCommittedUnchanged(path: String): Boolean =
        run("ls-files", "--error-unmatch", "--", path).ok && run("status", "--porcelain=v1", "--", path).out.isBlank()

    fun worktreeAdd(path: File, branch: String, base: String) {
        must("worktree", "add", "-b", branch, path.path, base)
    }

    fun worktreeRemove(path: File) {
        run("worktree", "remove", "--force", path.path)
    }

    fun deleteBranch(name: String) {
        run("branch", "-D", name)
    }

    fun add(vararg paths: String) {
        must("add", "-f", "--", *paths)
    }

    fun addAll() {
        must("add", "-A")
    }

    /** Commits what is staged with [message] and returns the new full commit id. */
    fun commit(message: String): String {
        must("-c", "user.useConfigOnly=false", "commit", "--no-gpg-sign", "-m", message)
        return head() ?: throw GitFailure("git commit left no HEAD")
    }

    /** Commits only [paths] (even if other changes are staged) and returns the new full commit id. */
    fun commitFiles(message: String, vararg paths: String): String {
        add(*paths)
        must("-c", "user.useConfigOnly=false", "commit", "--no-gpg-sign", "-m", message, "--only", "--", *paths)
        return head() ?: throw GitFailure("git commit left no HEAD")
    }

    /** Stages everything except `.acadus/runs/` and `.acadus/implementations/`. */
    fun addAllExceptRecords() {
        must("add", "-A", "--", ".", ":(exclude).acadus/runs", ":(exclude).acadus/implementations")
    }

    fun hasStaged(): Boolean = !run("diff", "--cached", "--quiet").ok

    fun showFile(rev: String, path: String): String? = run("show", "$rev:$path").takeIf { it.ok }?.out

    /** Whether [ancestor] is an ancestor of (or the same as) [descendant]. */
    fun isAncestor(ancestor: String, descendant: String): Boolean = run("merge-base", "--is-ancestor", ancestor, descendant).ok

    fun changedFiles(from: String, to: String): List<String> =
        must("diff", "--name-only", "$from..$to").lines().filter { it.isNotBlank() }

    fun log(from: String, to: String): List<String> =
        must("log", "--format=%H%x09%s", "$from..$to").lines().filter { it.isNotBlank() }
}
