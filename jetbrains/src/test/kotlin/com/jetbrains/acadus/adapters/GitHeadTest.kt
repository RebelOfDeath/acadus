package com.jetbrains.acadus.adapters

import junit.framework.TestCase
import java.io.File
import java.nio.file.Files

class GitHeadTest : TestCase() {

    private fun tempDir(): File = Files.createTempDirectory("acadus-githead").toFile().canonicalFile

    private fun git(dir: File, vararg args: String): String {
        val p = ProcessBuilder(listOf("git") + args).directory(dir).redirectErrorStream(true).start()
        val out = p.inputStream.bufferedReader().readText()
        assertEquals(out, 0, p.waitFor())
        return out.trim()
    }

    private fun repo(): File = tempDir().also {
        git(it, "init", "-q")
        git(it, "config", "user.email", "test@example.com")
        git(it, "config", "user.name", "Test")
    }

    fun testFullCommitIdOfAFreshRepository() {
        val dir = repo()
        File(dir, "a.txt").writeText("a")
        git(dir, "add", ".")
        git(dir, "commit", "-q", "-m", "first")

        val state = GitHead.inspect(dir)

        assertTrue(state.inGit)
        assertFalse(state.dirty)
        val commit = state.commit!!
        assertEquals(git(dir, "rev-parse", "HEAD"), commit)
        assertTrue(commit, GitHead.FULL_COMMIT.matches(commit))
        // The seven-character form the graph keeps is a prefix of it, not a replacement.
        assertEquals(git(dir, "rev-parse", "--short=7", "HEAD"), commit.take(7))
    }

    fun testDirtyTreeIsReportedForTrackedChangesOnly() {
        val dir = repo()
        File(dir, "a.txt").writeText("a")
        git(dir, "add", ".")
        git(dir, "commit", "-q", "-m", "first")
        File(dir, "untracked.txt").writeText("x")
        assertFalse(GitHead.inspect(dir).dirty)

        File(dir, "a.txt").writeText("changed")

        val state = GitHead.inspect(dir)
        assertTrue(state.dirty)
        assertNotNull(state.commit)
    }

    fun testRepositoryWithoutACommitIsInGitWithNoCommit() {
        val dir = repo()

        val state = GitHead.inspect(dir)
        assertTrue(state.inGit)
        assertNull(state.commit)
        assertFalse(state.dirty)
    }

    fun testFolderOutsideGitIsNotInGit() {
        val dir = tempDir()
        // A temp directory under a repository would be "in git", so skip when the environment does that.
        if (GitHead.inspect(dir).inGit) return

        assertEquals(GitHead.NOT_IN_GIT, GitHead.inspect(dir))
        assertEquals(GitHead.NOT_IN_GIT, GitHead.inspect(File(dir, "missing")))
    }

    fun testNormalizeAcceptsOnlyFullLowerCaseIds() {
        val sha1 = "3f1c9a7b52e04d8a6c1f90b3e7d2a4c58b6e0f19"
        val sha256 = sha1 + "0123456789abcdef01234567"
        assertEquals(sha1, GitHead.normalize(sha1))
        assertEquals(sha1, GitHead.normalize("  ${sha1.uppercase()}\n"))
        assertEquals(sha256, GitHead.normalize(sha256))
        assertNull(GitHead.normalize(sha1.take(7)))
        assertNull(GitHead.normalize(sha1.take(39)))
        assertNull(GitHead.normalize(sha1 + "0"))
        assertNull(GitHead.normalize(null))
        assertNull(GitHead.normalize("zz" + sha1.drop(2)))
    }

    private fun commitAll(dir: File) {
        git(dir, "add", ".")
        git(dir, "commit", "-q", "-m", "c")
    }

    fun testUntrackedScriptMakesTheRunDirty() {
        val dir = repo()
        File(dir, "README.md").writeText("r")
        commitAll(dir)
        File(dir, "scripts").mkdirs()
        File(dir, "scripts/new.py").writeText("print(1)")
        // Output files and the like that are untracked do not count: only the producer's own files do.
        File(dir, "out.txt").writeText("x")

        assertFalse(GitHead.inspect(File(dir, "scripts/new.py")).dirty)
        assertTrue(GitHead.inspect(File(dir, "scripts/new.py"), listOf("scripts/new.py"), dir).dirty)
        assertFalse(GitHead.inspect(File(dir, "scripts/new.py"), listOf("README.md"), dir).dirty)
    }

    fun testUntrackedInputAndGlobAreDirtyToo() {
        val dir = repo()
        File(dir, "scripts").mkdirs()
        File(dir, "scripts/a.py").writeText("a")
        commitAll(dir)
        File(dir, "data").mkdirs()
        File(dir, "data/x.csv").writeText("1")

        assertTrue(GitHead.inspect(File(dir, "scripts/a.py"), listOf("scripts/a.py", "data/x.csv"), dir).dirty)
        assertTrue(GitHead.inspect(File(dir, "scripts/a.py"), listOf("scripts/a.py", "data/*.csv"), dir).dirty)
        assertFalse(GitHead.inspect(File(dir, "scripts/a.py"), listOf("scripts/a.py"), dir).dirty)
    }

    fun testIgnoredScriptIsDirty() {
        val dir = repo()
        File(dir, ".gitignore").writeText("local/\n")
        commitAll(dir)
        File(dir, "local").mkdirs()
        File(dir, "local/run.py").writeText("print(1)")

        assertTrue(GitHead.inspect(File(dir, "local/run.py"), listOf("local/run.py"), dir).dirty)
    }

    fun testModifiedTrackedScriptIsDirtyAndACleanOneIsNot() {
        val dir = repo()
        File(dir, "s.py").writeText("1")
        commitAll(dir)
        assertFalse(GitHead.inspect(File(dir, "s.py"), listOf("s.py"), dir).dirty)

        File(dir, "s.py").writeText("2")

        assertTrue(GitHead.inspect(File(dir, "s.py"), listOf("s.py"), dir).dirty)
    }

    fun testTheRepositoryOfTheScriptIsTheOneAskedNotTheProjectsOwn() {
        val outer = repo()
        File(outer, "a.txt").writeText("a")
        commitAll(outer)
        val inner = File(outer, "tools/inner").also { it.mkdirs() }
        git(inner, "init", "-q")
        git(inner, "config", "user.email", "test@example.com")
        git(inner, "config", "user.name", "Test")
        File(inner, "s.py").writeText("1")
        commitAll(inner)

        val fromInner = GitHead.inspect(File(inner, "s.py"))
        val fromOuter = GitHead.inspect(File(outer, "a.txt"))

        assertEquals(inner.canonicalFile, fromInner.root)
        assertEquals(outer.canonicalFile, fromOuter.root)
        assertEquals(git(inner, "rev-parse", "HEAD"), fromInner.commit)
        assertEquals(git(outer, "rev-parse", "HEAD"), fromOuter.commit)
        assertTrue(fromInner.commit != fromOuter.commit)
    }
}
