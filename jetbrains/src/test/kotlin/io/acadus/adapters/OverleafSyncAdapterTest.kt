package io.acadus.adapters

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.CapturingProcessHandler
import com.intellij.execution.process.ProcessOutput
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.EmptyProgressIndicator
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import io.acadus.engine.ProvenanceGraphService
import io.acadus.model.OverleafSyncResult
import io.acadus.settings.AcadusProjectSettings
import io.acadus.settings.OverleafCredentials
import java.io.File
import java.nio.file.Files

/**
 * "Mocks" Overleaf by pointing the adapter at a real local bare git repo instead of
 * https://git.overleaf.com/...; Overleaf's sync surface IS plain git, so a file:// bare repo
 * is a faithful stand-in for its official git-token remote, with no HTTP mocking required.
 */
class OverleafSyncAdapterTest : BasePlatformTestCase() {

    private lateinit var bareRepo: File
    private lateinit var realBaseDir: File

    override fun setUp() {
        super.setUp()
        bareRepo = Files.createTempDirectory("acadus-overleaf-remote").toFile()
        // BasePlatformTestCase's project root is an in-memory VFS path (e.g. "/src"), not a real
        // directory; but the adapter shells out to real `git`, so it needs a real filesystem
        // root. newAdapter() below overrides projectBaseDir() to point here instead.
        realBaseDir = Files.createTempDirectory("acadus-project").toFile()
        runGit(bareRepo, "init", "--bare")
        seedRemote("seed")

        val ps = AcadusProjectSettings.getInstance(project).also { it.ensureSeeded() }.state
        ps.manuscriptRoot = "paper/"
        ps.overleafRemoteUrl = "file://${bareRepo.absolutePath}"
        ps.overleafLastSyncedCommit = ""
    }

    override fun tearDown() {
        try {
            runCatching { bareRepo.deleteRecursively() }
            runCatching { realBaseDir.deleteRecursively() }
        } finally {
            super.tearDown()
        }
    }

    private fun newAdapter(): OverleafSyncAdapter = object : OverleafSyncAdapter(project) {
        override fun projectBaseDir(): File = realBaseDir
    }

    fun testPullImportsRemoteFile() {
        val adapter = newAdapter()
        val result = adapter.pull(EmptyProgressIndicator())

        assertTrue(result.success)
        assertTrue(result.conflicts.isEmpty())
        assertEquals(listOf("main.tex"), result.changedFiles)
        assertEquals("seed", manuscriptFile("main.tex").readText())
        assertTrue(AcadusProjectSettings.getInstance(project).state.overleafLastSyncedCommit.isNotBlank())
    }

    fun testPushSendsLocalChangesToRemote() {
        val adapter = newAdapter()
        adapter.pull(EmptyProgressIndicator())

        manuscriptFile("main.tex").writeText("local edit")
        val result = adapter.push(EmptyProgressIndicator())

        assertTrue(result.success)
        assertTrue(result.conflicts.isEmpty())
        assertEquals("local edit", readFileFromRemote("main.tex"))
    }

    fun testRecordsUnderAcadusStayOffOverleafWhenTheManuscriptIsTheProject() {
        AcadusProjectSettings.getInstance(project).state.manuscriptRoot = "."
        commitDirectlyToRemote(".acadus/comments/t2/t2.json", "{}")
        val comment = File(realBaseDir, ".acadus/comments/t1/t1.json").apply {
            parentFile.mkdirs()
            writeText("{}")
        }
        val adapter = newAdapter()
        adapter.pull(EmptyProgressIndicator())
        File(realBaseDir, "notes.tex").writeText("mine")

        val result = adapter.push(EmptyProgressIndicator())

        assertTrue(result.success)
        assertFalse(File(realBaseDir, ".acadus/comments/t2/t2.json").exists())
        assertTrue(comment.exists())
        assertEquals("mine", readFileFromRemote("notes.tex"))
        assertFalse(result.changedFiles.any { it.startsWith(".acadus/comments/t1") })
    }

    fun testPullImportsNestedMultiFileStructureFromRemote() {
        // A paper split into per-section .tex files linked via \input/\include from main.tex;
        // the common case for longer papers; must land in full, not just the root file.
        commitDirectlyToRemote("sections/intro.tex", "\\section{Intro}")
        commitDirectlyToRemote("sections/method.tex", "\\section{Method}")

        val adapter = newAdapter()
        val result = adapter.pull(EmptyProgressIndicator())

        assertTrue(result.success)
        assertTrue(result.conflicts.isEmpty())
        assertEquals("seed", manuscriptFile("main.tex").readText())
        assertEquals("\\section{Intro}", manuscriptFile("sections/intro.tex").readText())
        assertEquals("\\section{Method}", manuscriptFile("sections/method.tex").readText())
    }

    fun testPushCreatesNewLocalFileOnRemote() {
        val adapter = newAdapter()
        adapter.pull(EmptyProgressIndicator())

        File(manuscriptDir(), "sections/intro.tex").apply {
            parentFile.mkdirs()
            writeText("intro content")
        }
        val result = adapter.push(EmptyProgressIndicator())

        assertTrue(result.success)
        assertEquals("intro content", readFileFromRemote("sections/intro.tex"))
    }

    fun testConflictDetectedWhenBothSidesChangeSameFile() {
        val adapter = newAdapter()
        adapter.pull(EmptyProgressIndicator()) // establishes the sync base at "seed"

        commitDirectlyToRemote("main.tex", "remote change")
        manuscriptFile("main.tex").writeText("local change")

        val result = adapter.pull(EmptyProgressIndicator())

        assertTrue(result.success)
        assertEquals(1, result.conflicts.size)
        val conflict = result.conflicts.single()
        assertEquals("main.tex", conflict.path)
        assertEquals("local change", conflict.localContent)
        assertEquals("remote change", conflict.remoteContent)
        // Left untouched, not silently overwritten.
        assertEquals("local change", manuscriptFile("main.tex").readText())
    }

    fun testKeepLocalResolutionStopsReconflictingOnNextPull() {
        val adapter = newAdapter()
        adapter.pull(EmptyProgressIndicator()) // establishes the sync base at "seed"

        commitDirectlyToRemote("main.tex", "remote change")
        manuscriptFile("main.tex").writeText("local change")

        val first = adapter.pull(EmptyProgressIndicator())
        assertEquals(1, first.conflicts.size)

        // User picks "keep local" (Cancel in the dialog); the file itself is left untouched.
        val second = adapter.pull(EmptyProgressIndicator())

        assertTrue(second.success)
        assertTrue("conflict must not resurface once the user kept local", second.conflicts.isEmpty())
        assertEquals("local change", manuscriptFile("main.tex").readText())
    }

    fun testKeepLocalResolutionActuallyReachesRemoteOnNextPush() {
        val adapter = newAdapter()
        adapter.pull(EmptyProgressIndicator()) // establishes the sync base at "seed"

        commitDirectlyToRemote("main.tex", "remote change")
        manuscriptFile("main.tex").writeText("local change")

        val first = adapter.push(EmptyProgressIndicator())
        assertTrue(first.success)
        assertEquals(1, first.conflicts.size)
        assertEquals("remote change", readFileFromRemote("main.tex")) // not clobbered by the aborted push

        // User picks "keep local"; a second push (as PushToOverleafAction now retries automatically)
        // must actually send the local content instead of hitting the same conflict again.
        val second = adapter.push(EmptyProgressIndicator())

        assertTrue(second.success)
        assertTrue(second.conflicts.isEmpty())
        assertEquals("local change", readFileFromRemote("main.tex"))
    }

    fun testPushRetriesAfterConcurrentCollaboratorPush() {
        val adapter = newAdapter()
        adapter.pull(EmptyProgressIndicator())
        manuscriptFile("main.tex").writeText("local edit")

        var raceInjected = false
        val racyAdapter = object : OverleafSyncAdapter(project) {
            override fun projectBaseDir(): File = realBaseDir
            override fun runGit(workDir: File, indicator: ProgressIndicator, vararg args: String, token: String?): ProcessOutput {
                // Land a collaborator's push on the remote right as our own push is about to run,
                // so the real `git push` below is rejected as non-fast-forward; a faithful
                // reproduction of two people pushing to the same Overleaf project at once.
                if (!raceInjected && args.getOrNull(0) == "push" && args.getOrNull(2) == "HEAD:main") {
                    raceInjected = true
                    commitDirectlyToRemote("sections/other.tex", "collaborator addition")
                }
                return super.runGit(workDir, indicator, *args, token = token)
            }
        }

        val result = racyAdapter.push(EmptyProgressIndicator())

        assertTrue("push should recover by retrying after the race", result.success)
        assertTrue(result.conflicts.isEmpty())
        assertTrue("the race must actually have been injected for this test to be meaningful", raceInjected)
        assertEquals("local edit", readFileFromRemote("main.tex"))
        assertEquals("collaborator addition", readFileFromRemote("sections/other.tex"))
    }

    fun testPullAppliesRemoteOnlyChangeWithoutTouchingUnrelatedLocalEdit() {
        val adapter = newAdapter()
        adapter.pull(EmptyProgressIndicator())

        commitDirectlyToRemote("main.tex", "remote-only change")
        // A brand-new local file that was never synced must be left alone.
        File(manuscriptDir(), "notes.tex").writeText("my scratch notes")

        val result = adapter.pull(EmptyProgressIndicator())

        assertTrue(result.success)
        assertTrue(result.conflicts.isEmpty())
        assertEquals("remote-only change", manuscriptFile("main.tex").readText())
        assertEquals("my scratch notes", File(manuscriptDir(), "notes.tex").readText())
    }

    fun testPushExcludesLatexBuildArtifacts() {
        val adapter = newAdapter()
        adapter.pull(EmptyProgressIndicator())

        manuscriptFile("main.tex").writeText("\\documentclass{article}")
        manuscriptFile("main.pdf").writeText("fake compiled pdf bytes")
        manuscriptFile("main.aux").writeText("aux junk")
        manuscriptFile("main.log").writeText("log junk")
        manuscriptFile("main.fls").writeText("fls junk")
        manuscriptFile("main.fdb_latexmk").writeText("fdb junk")
        manuscriptFile("main.synctex.gz").writeText("synctex junk")

        val result = adapter.push(EmptyProgressIndicator())

        assertTrue(result.success)
        assertTrue(result.conflicts.isEmpty())
        assertRemoteFileMissing("main.pdf")
        assertRemoteFileMissing("main.aux")
        assertRemoteFileMissing("main.log")
        assertRemoteFileMissing("main.fls")
        assertRemoteFileMissing("main.fdb_latexmk")
        assertRemoteFileMissing("main.synctex.gz")
    }

    fun testPushIncludesGeneratedValuesFileAndFigureArtifactsOutsideManuscriptRoot() {
        myFixture.addFileToProject(
            ".acadus/manifest.yaml",
            """
            version: 1
            producers:
              - id: gen
                script: scripts/gen.py
                artifacts:
                  - id: fig1
                    kind: figure
                    path: figures/diagram.pdf
            """.trimIndent()
        )
        project.service<ProvenanceGraphService>().rebuild()

        File(realBaseDir, "acadus-values.tex").writeText("\\newcommand{\\acc}{99\\%}")
        File(realBaseDir, "figures/diagram.pdf").apply {
            parentFile.mkdirs()
            writeText("fake figure bytes")
        }

        val adapter = newAdapter()
        adapter.pull(EmptyProgressIndicator())

        manuscriptFile("main.tex").apply {
            parentFile.mkdirs()
            writeText("\\includegraphics{../figures/diagram.pdf}")
        }
        val result = adapter.push(EmptyProgressIndicator())

        assertTrue(result.success)
        assertTrue(result.conflicts.isEmpty())
        // The manuscript depends on files outside paper/, so the sync root widens to their
        // common ancestor (the project root) and main.tex is pushed nested under paper/;
        // otherwise its ../figures/ reference could never resolve on Overleaf's flat root.
        assertEquals("\\includegraphics{../figures/diagram.pdf}", readFileFromRemote("paper/main.tex"))
        assertEquals("\\newcommand{\\acc}{99\\%}", readFileFromRemote("acadus-values.tex"))
        assertEquals("fake figure bytes", readFileFromRemote("figures/diagram.pdf"))
    }

    // --- binary conflicts ---

    private val localBytes = byteArrayOf(0x89.toByte(), 0x50, 0x4e, 0x47, 0, 0xff.toByte(), 0xfe.toByte(), 0xc3.toByte(), 0x28, 0, 1)
    private val remoteBytes = byteArrayOf(0x89.toByte(), 0x50, 0x4e, 0x47, 0, 0xfe.toByte(), 0xff.toByte(), 0xc3.toByte(), 0x28, 0, 2)

    private fun binaryConflict(adapter: OverleafSyncAdapter): OverleafSyncResult {
        commitBytesToRemote("figs/plot.png", byteArrayOf(0, 1, 2, 3))
        adapter.pull(EmptyProgressIndicator())
        commitBytesToRemote("figs/plot.png", remoteBytes)
        manuscriptFile("figs/plot.png").writeBytes(localBytes)
        return adapter.pull(EmptyProgressIndicator())
    }

    fun testBinaryConflictIsNotDecodedAndKeepsLocalBytesAndSavesTheOverleafCopy() {
        val adapter = newAdapter()
        val result = binaryConflict(adapter)

        assertTrue(result.success)
        val conflict = result.conflicts.single()
        assertEquals("figs/plot.png", conflict.path)
        assertTrue(conflict.binary)
        assertNull(conflict.localContent)
        assertNull(conflict.remoteContent)
        assertEquals("figs/plot.overleaf.png", conflict.remoteCopy)
        assertTrue(manuscriptFile("figs/plot.png").readBytes().contentEquals(localBytes))
        assertTrue(manuscriptFile("figs/plot.overleaf.png").readBytes().contentEquals(remoteBytes))
    }

    fun testBinaryContentIsDetectedByItsBytesWhenTheExtensionIsUnknown() {
        val adapter = newAdapter()
        commitDirectlyToRemote("data.xyz", "a")
        adapter.pull(EmptyProgressIndicator())
        commitBytesToRemote("data.xyz", byteArrayOf(0xc3.toByte(), 0x28, 0xa0.toByte(), 0xa1.toByte()))
        manuscriptFile("data.xyz").writeText("b")

        assertEquals(listOf(true), adapter.pull(EmptyProgressIndicator()).conflicts.map { it.binary })
    }

    fun testPushSendsNothingWhileABinaryConflictIsOpen() {
        val adapter = newAdapter()
        binaryConflict(adapter)

        val pushed = adapter.push(EmptyProgressIndicator())

        assertTrue(pushed.success)
        assertEquals(listOf("figs/plot.png"), pushed.conflicts.map { it.path })
        assertTrue(readBytesFromRemote("figs/plot.png").contentEquals(remoteBytes))
        assertFalse(remoteHasFile("figs/plot.overleaf.png"))
        // Still open on the next pull, with both copies intact.
        assertEquals(listOf("figs/plot.png"), adapter.pull(EmptyProgressIndicator()).conflicts.map { it.path })
        assertTrue(manuscriptFile("figs/plot.png").readBytes().contentEquals(localBytes))
        assertTrue(manuscriptFile("figs/plot.overleaf.png").readBytes().contentEquals(remoteBytes))
    }

    fun testKeepingTheLocalBinaryFileSendsExactlyItsBytes() {
        val adapter = newAdapter()
        binaryConflict(adapter)

        assertTrue(adapter.resolveBinaryConflicts(mapOf("figs/plot.png" to false)).isEmpty())
        assertFalse(manuscriptFile("figs/plot.overleaf.png").exists())
        val pushed = adapter.push(EmptyProgressIndicator())

        assertTrue(pushed.success)
        assertTrue(pushed.conflicts.isEmpty())
        assertTrue(readBytesFromRemote("figs/plot.png").contentEquals(localBytes))
        assertFalse(remoteHasFile("figs/plot.overleaf.png"))
    }

    fun testTakingTheOverleafBinaryFileWritesItsBytesExactly() {
        val adapter = newAdapter()
        binaryConflict(adapter)

        assertTrue(adapter.resolveBinaryConflicts(mapOf("figs/plot.png" to true)).isEmpty())

        assertTrue(manuscriptFile("figs/plot.png").readBytes().contentEquals(remoteBytes))
        assertFalse(manuscriptFile("figs/plot.overleaf.png").exists())
        assertTrue(adapter.push(EmptyProgressIndicator()).conflicts.isEmpty())
        assertTrue(readBytesFromRemote("figs/plot.png").contentEquals(remoteBytes))
    }

    fun testABinaryFileEditedOnlyLocallyIsNotAConflict() {
        val adapter = newAdapter()
        commitBytesToRemote("figs/plot.png", remoteBytes)
        adapter.pull(EmptyProgressIndicator())
        manuscriptFile("figs/plot.png").writeBytes(localBytes)

        assertTrue(adapter.pull(EmptyProgressIndicator()).conflicts.isEmpty())
        assertTrue(adapter.push(EmptyProgressIndicator()).conflicts.isEmpty())
        assertTrue(readBytesFromRemote("figs/plot.png").contentEquals(localBytes))
    }

    fun testResolveBinaryConflictsRefusesAPathThatIsNotAnOpenConflict() {
        val adapter = newAdapter()
        binaryConflict(adapter)

        assertEquals(listOf("main.tex", "../escape.png"), adapter.resolveBinaryConflicts(mapOf("main.tex" to true, "../escape.png" to true)))
        assertEquals("seed", manuscriptFile("main.tex").readText())
    }

    // --- files that exist on Overleaf are not deleted by a push (sync root wider than the manuscript) ---

    private fun widenSyncRoot() {
        File(realBaseDir, "acadus-values.tex").writeText("\\newcommand{\\acc}{99}")
    }

    fun testPushKeepsAnOverleafOnlyRootFileThatAPullWroteOutsideTheManuscriptFolder() {
        widenSyncRoot()
        commitDirectlyToRemote("README.txt", "about this project")
        val adapter = newAdapter()

        assertTrue(adapter.pull(EmptyProgressIndicator()).success)
        assertEquals("about this project", File(realBaseDir, "README.txt").readText())
        assertTrue(adapter.push(EmptyProgressIndicator()).success)
        assertEquals("about this project", readFileFromRemote("README.txt"))
        assertEquals("\\newcommand{\\acc}{99}", readFileFromRemote("acadus-values.tex"))
        adapter.pull(EmptyProgressIndicator())
        adapter.push(EmptyProgressIndicator())
        assertEquals("about this project", readFileFromRemote("README.txt"))
    }

    fun testPushStillRemovesAPulledRootFileThatTheUserDeletedLocally() {
        widenSyncRoot()
        commitDirectlyToRemote("README.txt", "about this project")
        val adapter = newAdapter()
        adapter.pull(EmptyProgressIndicator())
        adapter.push(EmptyProgressIndicator())

        File(realBaseDir, "README.txt").delete()
        adapter.push(EmptyProgressIndicator())

        assertRemoteFileMissing("README.txt")
    }

    fun testFirstWidePullDoesNotOverwriteADifferentLocalFileOfTheSameName() {
        widenSyncRoot()
        File(realBaseDir, "README.txt").writeText("the project readme")
        commitDirectlyToRemote("README.txt", "overleaf readme")

        val result = newAdapter().pull(EmptyProgressIndicator())

        assertEquals(listOf("README.txt"), result.conflicts.map { it.path })
        assertEquals("the project readme", File(realBaseDir, "README.txt").readText())
    }

    fun testNothingIsDeletedOnOverleafWhenTheSyncRootWidensAfterFilesWereSynced() {
        commitDirectlyToRemote("README.txt", "about this project")
        commitDirectlyToRemote("sections/a.tex", "a")
        val adapter = newAdapter()
        adapter.pull(EmptyProgressIndicator())
        adapter.push(EmptyProgressIndicator())

        widenSyncRoot() // the values file appears outside the manuscript folder: the sync root becomes the project root
        adapter.pull(EmptyProgressIndicator())
        val pushed = adapter.push(EmptyProgressIndicator())

        assertTrue(pushed.success)
        assertEquals("about this project", readFileFromRemote("README.txt"))
        assertEquals("a", readFileFromRemote("sections/a.tex"))
        assertEquals("seed", readFileFromRemote("main.tex"))
    }

    // --- an interrupted sync does not wedge the shadow clone ---

    private fun shadowDir() = File(realBaseDir, ".acadus/overleaf-shadow")

    private fun shadowStatus(): String {
        val out = CapturingProcessHandler(GeneralCommandLine("git", "status", "--porcelain").withWorkDirectory(shadowDir())).runProcess(30_000)
        return out.stdout.trim()
    }

    /** A push that fails at `git commit`, as one killed between staging and commit; returns the adapter that did it. */
    private fun interruptedPush(): OverleafSyncAdapter {
        newAdapter().pull(EmptyProgressIndicator())
        manuscriptFile("main.tex").writeText("local edit")
        manuscriptFile("notes.tex").writeText("new local file")
        val interrupting = object : OverleafSyncAdapter(project) {
            override fun projectBaseDir(): File = realBaseDir
            override fun runGit(workDir: File, indicator: ProgressIndicator, vararg args: String, token: String?): ProcessOutput {
                if (args.contains("commit")) throw RuntimeException("interrupted")
                return super.runGit(workDir, indicator, *args, token = token)
            }
        }
        assertFalse(interrupting.push(EmptyProgressIndicator()).success)
        assertTrue("the staged copies must still be in the shadow clone", shadowStatus().isNotEmpty())
        return interrupting
    }

    fun testAPullRecoversTheShadowCloneWhenTheRemoteChangedTheSameFile() {
        interruptedPush()
        commitDirectlyToRemote("main.tex", "remote edit")

        val result = newAdapter().pull(EmptyProgressIndicator())

        assertTrue(result.success)
        assertEquals(listOf("main.tex"), result.conflicts.map { it.path })
        assertEquals("local edit", manuscriptFile("main.tex").readText())
        assertEquals("new local file", manuscriptFile("notes.tex").readText())
    }

    fun testThePushAfterAnInterruptedPushSendsTheLocalEdits() {
        interruptedPush()

        val result = newAdapter().push(EmptyProgressIndicator())

        assertTrue(result.success)
        assertEquals("local edit", readFileFromRemote("main.tex"))
        assertEquals("new local file", readFileFromRemote("notes.tex"))
        assertEquals("", shadowStatus())
    }

    fun testAStaleIndexLockLeftByAKilledGitIsRemoved() {
        val adapter = newAdapter()
        adapter.pull(EmptyProgressIndicator())
        File(shadowDir(), ".git/index.lock").writeText("")
        manuscriptFile("main.tex").writeText("local edit")

        assertTrue(adapter.push(EmptyProgressIndicator()).success)
        assertEquals("local edit", readFileFromRemote("main.tex"))
    }

    fun testAMergeLeftOpenInTheShadowCloneIsAbandoned() {
        val adapter = newAdapter()
        adapter.pull(EmptyProgressIndicator())
        val head = CapturingProcessHandler(GeneralCommandLine("git", "rev-parse", "HEAD").withWorkDirectory(shadowDir())).runProcess(30_000).stdout.trim()
        File(shadowDir(), ".git/MERGE_HEAD").writeText("$head\n")
        File(shadowDir(), "main.tex").writeText("<<<<<<< conflict marker")
        commitDirectlyToRemote("other.tex", "x")

        assertTrue(adapter.pull(EmptyProgressIndicator()).success)
        assertEquals("x", manuscriptFile("other.tex").readText())
        assertEquals("seed", manuscriptFile("main.tex").readText())
        assertFalse(File(shadowDir(), ".git/MERGE_HEAD").exists())
    }

    fun testOverleafCredentialsRoundTripThroughPasswordSafe() {
        val url = "https://git.overleaf.com/some-project-id"
        OverleafCredentials.storeToken(url, "secret-token-123")
        assertEquals("secret-token-123", OverleafCredentials.resolveToken(url))

        OverleafCredentials.storeToken(url, null)
        assertNull(OverleafCredentials.resolveToken(url))
    }

    fun testFailedFetchNeverExposesTokenInErrorOrGitArguments() {
        // Nothing listens on port 1, so the fetch fails fast with git's own "unable to access"
        // error, the same path a wrong token or an Overleaf outage takes.
        val url = "https://127.0.0.1:1/acadus-test-project"
        val secret = "olp_secret_token_123"
        AcadusProjectSettings.getInstance(project).state.overleafRemoteUrl = url
        OverleafCredentials.storeToken(url, secret)
        val seenArgs = mutableListOf<String>()
        var seenToken: String? = null
        val adapter = object : OverleafSyncAdapter(project) {
            override fun projectBaseDir(): File = realBaseDir
            override fun runGit(workDir: File, indicator: ProgressIndicator, vararg args: String, token: String?): ProcessOutput {
                seenArgs += args
                if (args.firstOrNull() == "fetch") seenToken = token
                return super.runGit(workDir, indicator, *args, token = token)
            }
        }
        try {
            val result = adapter.pull(EmptyProgressIndicator())

            assertFalse(result.success)
            assertNotNull(result.error)
            assertFalse("token leaked into the error: ${result.error}", result.error!!.contains(secret))
            assertFalse("token leaked into git's argv", seenArgs.any { it.contains(secret) })
            assertEquals("the token must still reach the fetch, just not through argv", secret, seenToken)
        } finally {
            OverleafCredentials.storeToken(url, null)
        }
    }

    fun testCredentialHelperHandsTokenToGitThroughTheEnvironment() {
        val process = ProcessBuilder(
            listOf("git") + OverleafSyncAdapter.credentialHelperArgs() + listOf("credential", "fill")
        ).apply {
            environment()[OverleafSyncAdapter.TOKEN_ENV] = "olp_secret_token_123"
            environment()["GIT_TERMINAL_PROMPT"] = "0"
            redirectErrorStream(true)
        }.start()
        process.outputStream.bufferedWriter().use {
            it.write("protocol=https\nhost=git.overleaf.com\npath=abc123\n\n")
        }
        val output = process.inputStream.bufferedReader().readText()
        assertEquals(output, 0, process.waitFor())

        assertTrue(output, output.lines().contains("username=git"))
        assertTrue(output, output.lines().contains("password=olp_secret_token_123"))
    }

    // --- fixture helpers -----------------------------------------------------------------

    private fun manuscriptDir(): File = File(realBaseDir, "paper")

    private fun manuscriptFile(rel: String): File = File(manuscriptDir(), rel)

    private fun seedRemote(mainTexContent: String) {
        val seed = Files.createTempDirectory("acadus-overleaf-seed").toFile()
        try {
            runGit(seed, "clone", bareRepo.absolutePath, ".")
            checkoutMain(seed, fromOrigin = false)
            File(seed, "main.tex").writeText(mainTexContent)
            runGit(seed, "add", "-A")
            runGit(seed, "-c", "user.email=seed@test.com", "-c", "user.name=Seed", "commit", "-m", "seed")
            runGit(seed, "push", "origin", "HEAD:main")
        } finally {
            seed.deleteRecursively()
        }
    }

    private fun commitDirectlyToRemote(rel: String, content: String) {
        val edit = Files.createTempDirectory("acadus-overleaf-edit").toFile()
        try {
            runGit(edit, "clone", bareRepo.absolutePath, ".")
            checkoutMain(edit, fromOrigin = true)
            File(edit, rel).apply {
                parentFile.mkdirs()
                writeText(content)
            }
            runGit(edit, "add", "-A")
            runGit(edit, "-c", "user.email=remote@test.com", "-c", "user.name=Remote", "commit", "-m", "remote change")
            runGit(edit, "push", "origin", "HEAD:main")
        } finally {
            edit.deleteRecursively()
        }
    }

    private fun commitBytesToRemote(rel: String, bytes: ByteArray) {
        val edit = Files.createTempDirectory("acadus-overleaf-edit").toFile()
        try {
            runGit(edit, "clone", bareRepo.absolutePath, ".")
            checkoutMain(edit, fromOrigin = true)
            File(edit, rel).apply {
                parentFile.mkdirs()
                writeBytes(bytes)
            }
            runGit(edit, "add", "-A")
            runGit(edit, "-c", "user.email=remote@test.com", "-c", "user.name=Remote", "commit", "-m", "remote change")
            runGit(edit, "push", "origin", "HEAD:main")
        } finally {
            edit.deleteRecursively()
        }
    }

    private fun readBytesFromRemote(rel: String): ByteArray {
        val verify = Files.createTempDirectory("acadus-overleaf-verify").toFile()
        try {
            runGit(verify, "clone", bareRepo.absolutePath, ".")
            checkoutMain(verify, fromOrigin = true)
            return File(verify, rel).readBytes()
        } finally {
            verify.deleteRecursively()
        }
    }

    private fun remoteHasFile(rel: String): Boolean {
        val verify = Files.createTempDirectory("acadus-overleaf-verify").toFile()
        try {
            runGit(verify, "clone", bareRepo.absolutePath, ".")
            checkoutMain(verify, fromOrigin = true)
            return File(verify, rel).exists()
        } finally {
            verify.deleteRecursively()
        }
    }

    private fun readFileFromRemote(rel: String): String {
        val verify = Files.createTempDirectory("acadus-overleaf-verify").toFile()
        try {
            runGit(verify, "clone", bareRepo.absolutePath, ".")
            checkoutMain(verify, fromOrigin = true)
            return File(verify, rel).readText()
        } finally {
            verify.deleteRecursively()
        }
    }

    private fun assertRemoteFileMissing(rel: String) {
        val verify = Files.createTempDirectory("acadus-overleaf-verify").toFile()
        try {
            runGit(verify, "clone", bareRepo.absolutePath, ".")
            checkoutMain(verify, fromOrigin = true)
            assertFalse("expected $rel not to be pushed to Overleaf", File(verify, rel).exists())
        } finally {
            verify.deleteRecursively()
        }
    }

    /**
     * Explicitly checks out a local branch literally named "main" after cloning. A plain `git
     * clone` checks out whatever the bare repo's symbolic HEAD points to, which defaults to
     * "master" unless `init.defaultBranch` is configured; but every commit in these tests is
     * pushed to "main" via an explicit `HEAD:main` refspec, so a clone can land on a dangling,
     * unborn "master" with an empty working tree (silent `NoSuchFileException` later) and, if
     * something then commits on top of that empty branch and pushes `HEAD:main`, a spurious
     * non-fast-forward rejection (the new commit shares no history with "main"'s real tip).
     */
    private fun checkoutMain(dir: File, fromOrigin: Boolean) {
        if (fromOrigin) {
            runGit(dir, "checkout", "-B", "main", "origin/main")
        } else {
            runGit(dir, "checkout", "-B", "main")
        }
    }

    private fun runGit(dir: File, vararg args: String) {
        val cmd = GeneralCommandLine(listOf("git") + args.toList()).withWorkDirectory(dir)
        val out = CapturingProcessHandler(cmd).runProcess(30_000)
        check(out.exitCode == 0) { "git ${args.joinToString(" ")} failed: ${out.stderr}\n${out.stdout}" }
    }
}
