package com.jetbrains.acadus.adapters

import com.intellij.openapi.progress.EmptyProgressIndicator
import com.intellij.openapi.project.guessProjectDir
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.model.ArtifactDecl
import com.jetbrains.acadus.model.ArtifactKind
import com.jetbrains.acadus.model.Producer
import com.jetbrains.acadus.model.RunRecord
import com.jetbrains.acadus.model.RunRecords
import com.jetbrains.acadus.settings.AcadusRunnerSettings
import com.jetbrains.acadus.settings.AcadusSettings
import com.jetbrains.acadus.settings.RunnerKind
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.time.Instant

/**
 * Runs real scripts, so it needs a Python on PATH (the light test project has no SDK); the
 * process tests are skipped without one.
 */
class ExecutionServiceTest : BasePlatformTestCase() {

    private val baseDir get() = File(project.basePath!!)
    private val runsDir get() = File(baseDir, ".acadus/runs")
    private var previousTimeout = 0
    private lateinit var previousRunner: AcadusRunnerSettings.State

    override fun setUp() {
        super.setUp()
        // These tests run scripts with the built-in runner; acadus-exp is the default runner.
        previousRunner = AcadusRunnerSettings.getInstance(project).state.copy()
        AcadusRunnerSettings.getInstance(project).state.runner = RunnerKind.BUILT_IN
        previousTimeout = AcadusSettings.getInstance().state.executionTimeoutSeconds
        runsDir.deleteRecursively()
    }

    override fun tearDown() {
        try {
            AcadusRunnerSettings.getInstance(project).loadState(previousRunner)
            AcadusSettings.getInstance().state.executionTimeoutSeconds = previousTimeout
            runsDir.deleteRecursively()
            File(baseDir, "scripts").deleteRecursively()
            File(baseDir, "work").deleteRecursively()
            File(baseDir, "out").deleteRecursively()
            File(baseDir, ".git").deleteRecursively()
        } finally {
            super.tearDown()
        }
    }

    private fun pythonOnPath(): Boolean = listOf("python3", "python").any {
        runCatching { ProcessBuilder(it, "--version").start().waitFor() == 0 }.getOrDefault(false)
    }

    private fun script(name: String, body: String): String {
        File(baseDir, "scripts/$name").apply { parentFile.mkdirs(); writeText(body.trimIndent()) }
        return "scripts/$name"
    }

    fun testDefaultInterpreterProducerGetsArgsEnvAndCwd() {
        if (!pythonOnPath()) return
        File(baseDir, "work").mkdirs()
        val producer = Producer(
            id = "echo",
            script = script(
                "echo.py",
                """
                import os, sys
                print(sys.argv[1:], os.environ.get("SEED"), os.path.basename(os.getcwd()))
                """
            ),
            args = listOf("--epochs", "3"),
            env = mapOf("SEED" to "7"),
            cwd = "work",
            artifacts = emptyList()
        )

        val result = ExecutionService(project).runScript(producer, EmptyProgressIndicator())

        assertTrue(result.stderr, result.succeeded)
        assertEquals("['--epochs', '3'] 7 work", result.stdout.trim())
    }

    fun testTimeoutIsReportedAsTimeoutAndRecorded() {
        if (!pythonOnPath()) return
        AcadusSettings.getInstance().state.executionTimeoutSeconds = 1
        val producer = Producer(id = "slow", script = script("slow.py", "import time; time.sleep(30)"), artifacts = emptyList())

        val result = ExecutionService(project).runScript(producer, EmptyProgressIndicator())

        assertTrue(result.timedOut)
        assertFalse(result.succeeded)
        val record = Json { ignoreUnknownKeys = true }
            .decodeFromString<RunRecord>(runsDir.listFiles { f -> f.extension == "json" }!!.single().readText())
        assertTrue(record.timedOut)
        assertEquals("failed", record.state)
        assertEquals(listOf("running", "failed"), record.stateHistory.map { it.state })
    }

    fun testCancellationIsReportedAsCancelled() {
        if (!pythonOnPath()) return
        val producer = Producer(id = "slow", script = script("slow.py", "import time; time.sleep(30)"), artifacts = emptyList())
        val indicator = EmptyProgressIndicator()
        Thread { Thread.sleep(500); indicator.cancel() }.start()

        val result = ExecutionService(project).runScript(producer, indicator)

        assertTrue(result.cancelled)
        assertFalse(result.timedOut)
        assertFalse(result.succeeded)
        val record = records().single()
        assertEquals("cancelled", record.state)
        assertTrue(record.cancelled)
        assertEquals(listOf("running", "cancelled"), record.stateHistory.map { it.state })
    }

    fun testRunsInTheSameMillisecondGetDistinctRecordNames() {
        runsDir.mkdirs()
        val at = Instant.parse("2026-09-29T10:15:30.123Z")

        val first = ExecutionService.uniqueRunPrefix(runsDir, "train", at)
        File(runsDir, "$first.json").writeText("{}")
        val second = ExecutionService.uniqueRunPrefix(runsDir, "train", at)

        assertEquals("train-2026-09-29T10-15-30-123", first)
        assertEquals("train-2026-09-29T10-15-30-123-2", second)
    }

    fun testRunRecordHasAStableRunIdEqualToItsFilePrefix() {
        if (!pythonOnPath()) return
        val producer = Producer(id = "quick", script = script("quick.py", "print('hi')"), artifacts = emptyList())

        ExecutionService(project).runScript(producer, EmptyProgressIndicator())
        ExecutionService(project).runScript(producer, EmptyProgressIndicator())

        val files = runsDir.listFiles { f -> f.extension == "json" }!!.sortedBy { it.name }
        assertEquals(2, files.size)
        val ids = files.map { Json { ignoreUnknownKeys = true }.decodeFromString<RunRecord>(it.readText()).runId }
        assertEquals(files.map { it.nameWithoutExtension }, ids)
        assertEquals(2, ids.toSet().size)
        assertTrue(ids.all { it!!.startsWith("quick-") })
    }

    fun testRunRecordKeepsTheFingerprintAsItWasAfterTheRun() {
        if (!pythonOnPath()) return
        val producer = Producer(
            id = "writer",
            script = script("writer.py", "import os; os.makedirs('out', exist_ok=True); open('out/a.txt','w').write('one')"),
            cwd = ".",
            artifacts = listOf(ArtifactDecl("a", ArtifactKind.FIGURE, "out/a.txt"))
        )

        ExecutionService(project).runScript(producer, EmptyProgressIndicator())
        val first = records().single()
        File(baseDir, "out/a.txt").writeText("two")
        ExecutionService(project).runScript(producer.copy(script = script("writer.py", "open('out/a.txt','w').write('three')")), EmptyProgressIndicator())
        val reread = records().first { it.runId == first.runId }

        // A later run of the producer leaves the earlier record alone.
        assertEquals(first, reread)
        assertNotNull(first.inputsHash)
        assertTrue(first.inputsHash!!, first.inputsHash!!.startsWith("sha256:"))
        // The light test project's content root is an in-memory file system, which the script's
        // file on disk is not part of, so the output hash can only be checked in a real project.
        if (project.guessProjectDir()?.fileSystem?.protocol == "file") {
            assertTrue(first.outputsHash.toString(), first.outputsHash["a"]!!.startsWith("sha256:"))
        }
        assertNotNull(first.producedAt)
        // The test project's folder is not under git: no commit, and in_git is written as false.
        if (!GitHead.inspect(baseDir).inGit) {
            assertFalse(first.inGit)
            assertNull(first.producedAtCommit)
        }
        if (!first.inGit) assertTrue(runsDir.listFiles { f -> f.extension == "json" }!!.first().readText().contains("\"in_git\": false"))
    }


    fun testRunsOfOneProducerAreSerializedAndGetDistinctIds() {
        if (!pythonOnPath()) return
        val marks = File(baseDir, "work/marks.txt").also { it.parentFile.mkdirs(); it.delete() }
        val producer = Producer(
            id = "serial",
            script = script("serial.py", "import time\nf = open('${marks.path.replace("\\", "/")}', 'a')\nf.write('S')\nf.flush()\ntime.sleep(0.6)\nf.write('E')\nf.close()"),
            artifacts = emptyList()
        )

        val threads = (1..2).map { Thread { ExecutionService(project).runScript(producer, EmptyProgressIndicator()) }.also { it.start() } }
        // The test runs on the EDT, which the runs' file refresh needs, so keep it turning while they work.
        while (threads.any { it.isAlive }) {
            com.intellij.testFramework.PlatformTestUtil.dispatchAllEventsInIdeEventQueue()
            Thread.sleep(20)
        }

        // Never "SS": the second run waited for the first to finish.
        assertEquals("SESE", marks.readText())
        val ids = records().map { it.runId }
        assertEquals(2, ids.toSet().size)
    }

    fun testReservedRunNameHoldsTheIdAndNoEmptyPlaceholderSurvivesARun() {
        runsDir.mkdirs()
        val at = Instant.parse("2026-09-29T10:15:30.123Z")

        val prefix = ExecutionService.uniqueRunPrefix(runsDir, "train", at)

        // The claim is the empty file itself, created atomically.
        assertTrue(File(runsDir, "$prefix.json").isFile)
        assertEquals(0L, File(runsDir, "$prefix.json").length())

        if (!pythonOnPath()) return
        ExecutionService(project).runScript(Producer(id = "q", script = script("q.py", "print(1)"), artifacts = emptyList()), EmptyProgressIndicator())
        assertTrue(runsDir.listFiles { f -> f.extension == "json" && f.name.startsWith("q-") }!!.all { it.length() > 0 })
    }

    fun testOnlyOutputsModifiedSinceTheRunStartedCount() {
        val out = File(baseDir, "out").also { it.mkdirs() }
        val old = File(out, "old.txt").also { it.writeText("o"); it.setLastModified(1_000_000L) }
        val fresh = File(out, "fresh.txt").also { it.writeText("f") }
        val missing = ArtifactDecl("gone", ArtifactKind.FIGURE, "out/gone.txt")
        val artifacts = listOf(
            ArtifactDecl("old", ArtifactKind.FIGURE, "out/old.txt"),
            ArtifactDecl("fresh", ArtifactKind.FIGURE, "out/fresh.txt"),
            missing
        )

        val written = ExecutionService.artifactsWrittenSince(baseDir, artifacts, fresh.lastModified())

        assertEquals(listOf("fresh"), written.map { it.id })
        assertTrue(old.exists())
    }

    fun testFinishedRunWritesAVersion2RecordWithEveryField() {
        if (!pythonOnPath()) return
        // Bytes that a text round trip would change: a CRLF, a lone CR, and an invalid UTF-8 byte.
        val producer = Producer(
            id = "bytes",
            script = script(
                "bytes.py",
                """
                import sys
                sys.stdout.buffer.write(b"a\r\nb\r\xff")
                sys.stdout.flush()
                """
            ),
            args = listOf("--epochs", "3"),
            artifacts = emptyList()
        )

        val result = ExecutionService(project).runScript(producer, EmptyProgressIndicator())

        assertTrue(result.stderr, result.succeeded)
        val file = runsDir.listFiles { f -> f.extension == "json" }!!.single()
        val record = RunRecords.parse(file.readText(), file.nameWithoutExtension)
        assertEquals(2, Json.parseToJsonElement(file.readText()).jsonObject["schema_version"]!!.jsonPrimitive.content.toInt())
        assertEquals(file.nameWithoutExtension, record.runId)
        assertEquals("built-in", record.runner)
        assertEquals("finished", record.state)
        assertEquals(listOf("running", "finished"), record.stateHistory.map { it.state })
        assertEquals(0, record.exitCode)
        assertEquals(2, record.fingerprintVersion)
        assertEquals(record.timestamp, record.startedAt)
        assertEquals(record.stateHistory.last().at, record.endedAt)
        assertNotNull(record.durationMs)
        assertTrue(record.command!!.toString(), record.command!!.takeLast(3) == listOf(File(baseDir, "scripts/bytes.py").path, "--epochs", "3"))
        assertEquals(baseDir.path, record.cwd)
        assertFalse(record.hostName.isNullOrBlank())
        assertEquals("bare", record.environmentIdentity!!.kind)
        assertTrue(record.environmentIdentity!!.identity, record.environmentIdentity!!.identity.contains("python="))
        assertFalse("no machine path in the identity", record.environmentIdentity!!.identity.contains("/"))
        assertNull(record.envSignature?.interpreterPath)
        assertNotNull(record.inputsHash)
        // The hashes are of the exact bytes the command wrote, and the log file holds the same bytes.
        val written = byteArrayOf(0x61, 0x0d, 0x0a, 0x62, 0x0d, 0xff.toByte())
        val log = File(runsDir, record.stdoutFile!!)
        assertEquals(written.toList(), log.readBytes().toList())
        assertEquals(hashOf(written), record.stdoutHash)
        // An empty stream has the hash of no bytes and no file.
        assertNull(record.stderrFile)
        assertEquals(hashOf(ByteArray(0)), record.stderrHash)
        assertFalse(File(runsDir, "${record.runId}.err").exists())
    }

    private fun hashOf(bytes: ByteArray) = "sha256:" + java.security.MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    fun testFailedRunKeepsItsExitCodeAndIsFailed() {
        if (!pythonOnPath()) return
        val producer = Producer(id = "boom", script = script("boom.py", "import sys; sys.stderr.write('bad'); sys.exit(3)"), artifacts = emptyList())

        val result = ExecutionService(project).runScript(producer, EmptyProgressIndicator())

        assertEquals(3, result.exitCode)
        val record = records().single()
        assertEquals("failed", record.state)
        assertEquals(3, record.exitCode)
        assertEquals(listOf("running", "failed"), record.stateHistory.map { it.state })
        assertEquals("bad", File(runsDir, record.stderrFile!!).readText())
        assertEquals(hashOf("bad".toByteArray()), record.stderrHash)
        assertFalse(record.isFinished)
    }

    fun testCommandThatCannotStartLeavesAFailedRecordWithoutAnExitCode() {
        if (!pythonOnPath()) return
        val producer = Producer(id = "nowhere", script = script("nowhere.py", "print(1)"), cwd = "does-not-exist", artifacts = emptyList())

        val result = ExecutionService(project).runScript(producer, EmptyProgressIndicator())

        assertEquals(1, result.exitCode)
        val record = records().single()
        assertEquals("failed", record.state)
        assertNull(record.exitCode)
        assertEquals(listOf("running", "failed"), record.stateHistory.map { it.state })
        assertTrue("no empty placeholder or temporary file is left", runsDir.listFiles()!!.all { it.length() > 0 && !it.name.endsWith(".tmp") })
    }

    fun testRecordSaysRunningWhileTheCommandIsStillGoing() {
        if (!pythonOnPath()) return
        val producer = Producer(id = "slowish", script = script("slowish.py", "import time; time.sleep(2)"), artifacts = emptyList())
        val thread = Thread { ExecutionService(project).runScript(producer, EmptyProgressIndicator()) }.also { it.start() }

        var seen: RunRecord? = null
        val deadline = System.currentTimeMillis() + 10_000
        while (thread.isAlive && seen == null && System.currentTimeMillis() < deadline) {
            com.intellij.testFramework.PlatformTestUtil.dispatchAllEventsInIdeEventQueue()
            seen = runsDir.listFiles { f -> f.extension == "json" && f.length() > 0 }.orEmpty()
                .firstNotNullOfOrNull { f -> runCatching { RunRecords.parse(f.readText(), f.nameWithoutExtension) }.getOrNull() }
                ?.takeIf { it.state == "running" }
            Thread.sleep(20)
        }
        while (thread.isAlive) {
            com.intellij.testFramework.PlatformTestUtil.dispatchAllEventsInIdeEventQueue()
            Thread.sleep(20)
        }

        assertNotNull("a record that says running appears while the command runs", seen)
        assertNull(seen!!.exitCode)
        assertEquals(listOf("running"), seen.stateHistory.map { it.state })
        assertFalse("a running run is not one whose outputs may be relied on", seen.isFinished)
        assertEquals("finished", records().single().state)
    }

    fun testDirtyRunRecordsThePatchHashAndACleanOneDoesNot() {
        if (!pythonOnPath()) return
        fun git(vararg args: String) {
            val p = ProcessBuilder(listOf("git", "-c", "user.email=t@example.com", "-c", "user.name=T") + args).directory(baseDir).redirectErrorStream(true).start()
            val out = p.inputStream.bufferedReader().readText()
            assertEquals(out, 0, p.waitFor())
        }
        val producer = Producer(id = "dirty", script = script("dirty.py", "print('v1')"), artifacts = emptyList())
        git("init", "-q")
        git("add", "scripts/dirty.py")
        git("commit", "-q", "-m", "script")

        ExecutionService(project).runScript(producer, EmptyProgressIndicator())
        val clean = records().single()
        assertFalse(clean.producedDirty)
        assertNull(clean.patchHash)
        assertNotNull(clean.producedAtCommit)

        // A tracked change, and an untracked file the producer lists as an input.
        File(baseDir, "scripts/dirty.py").writeText("print('v2')\n")
        File(baseDir, "data").mkdirs()
        File(baseDir, "data/in.csv").writeText("a\n1\n")
        ExecutionService(project).runScript(producer.copy(inputs = listOf("data/in.csv")), EmptyProgressIndicator())

        val dirty = records().last()
        assertTrue(dirty.producedDirty)
        assertTrue(dirty.patchHash!!, dirty.patchHash!!.startsWith("sha256:"))
        assertEquals(GitHead.inspect(File(baseDir, "scripts/dirty.py"), listOf("scripts/dirty.py", "data/in.csv"), baseDir).patchHash, dirty.patchHash)
        File(baseDir, "data").deleteRecursively()
    }

    private fun records(): List<RunRecord> = runsDir.listFiles { f -> f.extension == "json" && f.length() > 0 }!!.sortedBy { it.name }
        .map { Json { ignoreUnknownKeys = true }.decodeFromString<RunRecord>(it.readText()) }
}
