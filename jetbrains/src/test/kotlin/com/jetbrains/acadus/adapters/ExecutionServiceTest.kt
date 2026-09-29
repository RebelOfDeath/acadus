package com.jetbrains.acadus.adapters

import com.intellij.openapi.progress.EmptyProgressIndicator
import com.intellij.testFramework.fixtures.BasePlatformTestCase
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
}
