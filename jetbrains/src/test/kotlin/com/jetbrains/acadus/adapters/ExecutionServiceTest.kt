package com.jetbrains.acadus.adapters

import com.intellij.openapi.progress.EmptyProgressIndicator
import com.intellij.openapi.project.guessProjectDir
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.model.ArtifactDecl
import com.jetbrains.acadus.model.ArtifactKind
import com.jetbrains.acadus.model.Producer
import com.jetbrains.acadus.model.RunRecord
import com.jetbrains.acadus.settings.AcadusSettings
import kotlinx.serialization.json.Json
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

    override fun setUp() {
        super.setUp()
        previousTimeout = AcadusSettings.getInstance().state.executionTimeoutSeconds
        runsDir.deleteRecursively()
    }

    override fun tearDown() {
        try {
            AcadusSettings.getInstance().state.executionTimeoutSeconds = previousTimeout
            runsDir.deleteRecursively()
            File(baseDir, "scripts").deleteRecursively()
            File(baseDir, "work").deleteRecursively()
            File(baseDir, "out").deleteRecursively()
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

    private fun records(): List<RunRecord> = runsDir.listFiles { f -> f.extension == "json" && f.length() > 0 }!!.sortedBy { it.name }
        .map { Json { ignoreUnknownKeys = true }.decodeFromString<RunRecord>(it.readText()) }
}
