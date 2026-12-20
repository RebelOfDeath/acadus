package com.jetbrains.acadus.model

import junit.framework.TestCase
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.nio.file.Files
import java.time.Instant

class RunRecordsTest : TestCase() {

    private val runId = "train-2026-10-31T10-00-00-001"

    private fun v2(): RunRecord = RunRecord(
        producerId = "train",
        script = "scripts/train.py",
        inputs = listOf("data/raw.csv"),
        artifacts = listOf(ArtifactDecl("acc", ArtifactKind.VALUE, "res/m.json", "$.acc", ".1%")),
        exitCode = 0,
        envSignature = EnvSignature("3.12.4", null, "sha256:abc"),
        timestamp = "2026-10-31T10:00:00.001Z",
        durationMs = 1200,
        stdoutFile = "$runId.out",
        runId = runId,
        inputsHash = "sha256:" + "a".repeat(64),
        outputsHash = mapOf("acc" to "sha256:" + "b".repeat(64)),
        producedAtCommit = "0123456789abcdef0123456789abcdef01234567",
        producedAt = "2026-10-31T10:00:02.000Z",
        producedDirty = true,
        tests = listOf(ProducerTest(null, "idea-x-k3x5q2", 2)),
        runner = RunRecords.BUILT_IN,
        state = RunState.FINISHED,
        stateHistory = listOf(StateEntry(RunState.RUNNING, "2026-10-31T10:00:00.001Z"), StateEntry(RunState.FINISHED, "2026-10-31T10:00:01.201Z")),
        command = listOf("python3", "/p/scripts/train.py"),
        cwd = "/p",
        hostName = "laptop",
        params = JsonObject(mapOf("lr" to JsonPrimitive(0.1))),
        seed = 7,
        experimentId = "exp-1",
        environmentIdentity = EnvironmentIdentity("bare", "lock=sha256:abc;python=3.12.4", JsonObject(mapOf("note" to JsonPrimitive("x")))),
        stdoutHash = "sha256:" + "c".repeat(64),
        stderrHash = "sha256:" + "d".repeat(64),
        patchHash = "sha256:" + "e".repeat(64),
        startedAt = "2026-10-31T10:00:00.001Z",
        endedAt = "2026-10-31T10:00:01.201Z"
    )

    fun testVersion2RecordRoundTrips() {
        val record = v2()

        val text = RunRecords.encode(record)
        val back = RunRecords.parse(text, runId)

        assertEquals(record, back)
        val o = Json.parseToJsonElement(text).jsonObject
        assertEquals("2", o["schema_version"]!!.jsonPrimitive.content)
        assertEquals("built-in", o["runner"]!!.jsonPrimitive.content)
        assertEquals("finished", o["state"]!!.jsonPrimitive.content)
        assertEquals(2, RunRecords.readVersion(text))
        assertTrue(text.endsWith("}\n"))
    }

    fun testUnknownKeysSurviveARewrite() {
        val o = Json.parseToJsonElement(RunRecords.encode(v2())).jsonObject
        val withExtra = JsonObject(o + ("x_future" to JsonObject(mapOf("a" to JsonPrimitive(1))))).toString()

        val record = RunRecords.parse(withExtra, runId)
        val rewritten = Json.parseToJsonElement(RunRecords.encode(record)).jsonObject

        assertEquals(setOf("x_future"), record.extra.keys)
        assertEquals("""{"a":1}""", rewritten["x_future"].toString())
    }

    fun testVersion1RecordReadsWithTheDocumentedDefaults() {
        val v1 = """
            {"producer_id":"train","script":"scripts/train.py","exit_code":2,"timed_out":false,"cancelled":false,
             "timestamp":"2026-10-30T09:15:00Z","duration_ms":2500,
             "env_signature":{"python_version":"3.12.4","interpreter_path":"/usr/bin/python3","deps_hash":"0123"}}
        """.trimIndent()

        val record = RunRecords.parse(v1, runId)

        assertEquals(1, RunRecords.readVersion(v1))
        assertEquals(2, record.schemaVersion)
        assertEquals(runId, record.runId)
        assertEquals("built-in", record.runner)
        assertEquals(RunState.FAILED, record.state)
        assertEquals(1, record.fingerprintVersion)
        assertEquals(2, record.exitCode)
        assertEquals("2026-10-30T09:15:00Z", record.startedAt)
        assertEquals("2026-10-30T09:15:02.500Z", record.endedAt)
        assertEquals(listOf(StateEntry(RunState.FAILED, "2026-10-30T09:15:02.500Z")), record.stateHistory)
        assertEquals(EnvironmentIdentity("bare", "lock=0123;python=3.12.4"), record.environmentIdentity)
        assertTrue(record.inGit)
        assertFalse(record.producedDirty)
        assertNull(record.patchHash)
        assertFalse(record.isFinished)
    }

    fun testVersion1RecordWithoutAnIdOrTimestampTakesBothFromTheFileName() {
        val record = RunRecords.parse("""{"producer_id":"train"}""", "train-2026-10-30T09-15-00-123-2")

        assertEquals("train-2026-10-30T09-15-00-123-2", record.runId)
        assertEquals("2026-10-30T09:15:00.123Z", record.timestamp)
        assertEquals(RunState.FINISHED, record.state)
        assertEquals(0, record.exitCode)
        assertNull(record.environmentIdentity)
        assertTrue(record.isFinished)
    }

    fun testStateOfAVersion1RecordFollowsCancelledThenTimeoutThenExitCode() {
        fun state(extra: String) = RunRecords.parse("""{"producer_id":"p"$extra}""", "p-2026-10-30T09-15-00-123").state
        assertEquals(RunState.CANCELLED, state(""","cancelled":true,"exit_code":1"""))
        assertEquals(RunState.FAILED, state(""","timed_out":true"""))
        assertEquals(RunState.FAILED, state(""","exit_code":1"""))
        assertEquals(RunState.FINISHED, state(""","exit_code":0"""))
    }

    fun testNullReadsLikeAnAbsentKey() {
        val record = RunRecords.parse("""{"producer_id":"p","script":null,"exit_code":null,"timestamp":null,"tests":null}""", "p-2026-10-30T09-15-00-123")

        assertNull(record.script)
        assertEquals(0, record.exitCode)
        assertTrue(record.tests.isEmpty())
    }

    fun testUnreadableRecordsAreRejectedWithAReason() {
        fun reason(text: String, fileId: String? = "x-1"): String = try {
            RunRecords.parse(text, fileId)
            fail("expected a RunRecordException for $text")
            ""
        } catch (e: RunRecordException) {
            e.message!!
        }
        assertTrue(reason("""{"producer_id":"p","schema_version":3}""").contains("schema_version"))
        assertTrue(reason("""{"script":"s"}""").contains("producer_id"))
        assertTrue(reason("""{"producer_id":"p"}""", null).contains("run_id"))
        assertTrue(reason("[]").contains("JSON object"))
        assertTrue(reason("not json").contains("JSON"))
        assertTrue(reason("""{"schema_version":2,"producer_id":"p","runner":"built-in","state":"running","timestamp":null}""").contains("state_history"))
        assertTrue(reason("""{"schema_version":2,"producer_id":"p","runner":"built-in","state":"paused","state_history":[],"timestamp":null}""").contains("paused"))
    }

    fun testExitCodeIsLeftOutWhileARunIsRunning() {
        val running = RunRecord(producerId = "p", runId = "p-1", exitCode = null, state = RunState.RUNNING,
            stateHistory = listOf(StateEntry(RunState.RUNNING, "2026-10-31T10:00:00.000Z")))

        val o = Json.parseToJsonElement(RunRecords.encode(running)).jsonObject

        assertFalse(o.containsKey("exit_code"))
        assertEquals("running", o["state"]!!.jsonPrimitive.content)
        assertNull(RunRecords.parse(RunRecords.encode(running), "p-1").exitCode)
    }

    // --- Lifecycle --------------------------------------------------------------------------------

    private fun running(): RunRecord {
        val start = Instant.parse("2026-10-31T10:00:00.000Z")
        return RunRecord(producerId = "p", runId = "p-1", exitCode = null, state = RunState.RUNNING,
            stateHistory = listOf(StateEntry(RunState.RUNNING, RunRecords.instant(start))), startedAt = RunRecords.instant(start))
    }

    fun testFinishingAppendsTheStateAndSetsTheEndAndTheDuration() {
        val done = RunRecords.transition(running(), RunState.FINISHED, Instant.parse("2026-10-31T10:00:02.500Z"), exitCode = 0)

        assertEquals(RunState.FINISHED, done.state)
        assertEquals(listOf(RunState.RUNNING, RunState.FINISHED), done.stateHistory.map { it.state })
        assertEquals("2026-10-31T10:00:02.500Z", done.endedAt)
        assertEquals(2500L, done.durationMs)
        assertEquals(0, done.exitCode)
        assertTrue(done.isFinished)
    }

    fun testCancellingSetsTheFlagAndFailingNeedsAFailure() {
        val at = Instant.parse("2026-10-31T10:00:01.000Z")

        val cancelled = RunRecords.transition(running(), RunState.CANCELLED, at, exitCode = 143)
        assertTrue(cancelled.cancelled)
        assertEquals(RunState.CANCELLED, cancelled.state)

        val timedOut = RunRecords.transition(running(), RunState.FAILED, at, exitCode = 0, timedOut = true)
        assertEquals(RunState.FAILED, timedOut.state)
        val neverStarted = RunRecords.transition(running(), RunState.FAILED, at, exitCode = null)
        assertNull(neverStarted.exitCode)

        assertRefused { RunRecords.transition(running(), RunState.FAILED, at, exitCode = 0) }
        assertRefused { RunRecords.transition(running(), RunState.FINISHED, at, exitCode = 1) }
        assertRefused { RunRecords.transition(running(), RunState.FINISHED, at, exitCode = 0, timedOut = true) }
        assertRefused { RunRecords.transition(running(), RunState.FINISHED, at, exitCode = 0, cancelled = true) }
    }

    fun testTheLifecycleTableIsEnforced() {
        val at = Instant.parse("2026-10-31T10:00:01.000Z")
        val done = RunRecords.transition(running(), RunState.FINISHED, at, exitCode = 0)

        assertRefused { RunRecords.transition(done, RunState.RUNNING, at) }
        assertRefused { RunRecords.transition(done, RunState.FINISHED, at) }
        assertRefused { RunRecords.transition(running(), RunState.RUNNING, at) }
        assertRefused { RunRecords.transition(running(), "paused", at) }
        // A run whose host vanished can still be settled when its status turns up.
        val lost = RunRecords.transition(running(), RunState.LOST, at)
        assertEquals(RunState.FINISHED, RunRecords.transition(lost, RunState.FINISHED, at, exitCode = 0).state)
        assertFalse(RunState.canMove(RunState.FAILED, RunState.FINISHED))
        assertTrue(RunState.canMove(RunState.QUEUED, RunState.RUNNING))
    }

    private fun assertRefused(block: () -> Unit) {
        try {
            block()
            fail("expected a RunRecordException")
        } catch (_: RunRecordException) {
        }
    }

    // --- Atomic writes ----------------------------------------------------------------------------

    private fun tempDir(): File = Files.createTempDirectory("acadus-records").toFile()

    fun testWriteReplacesTheFileAndLeavesNoTemporaryFile() {
        val dir = tempDir()
        try {
            val file = File(dir, "$runId.json")
            file.createNewFile()   // the claim: an empty file
            RunRecords.write(file, v2())

            assertEquals(v2(), RunRecords.parse(file.readText(), runId))
            assertEquals(listOf("$runId.json"), dir.list()!!.toList())
        } finally {
            dir.deleteRecursively()
        }
    }

    fun testAFailedWriteLeavesNoPartialFileAndTheOldOneIntact() {
        val dir = tempDir()
        try {
            // The rename cannot replace a folder that has content, so it fails after the temporary file is written.
            val blocked = File(dir, "blocked.json").also { it.mkdirs(); File(it, "keep").writeText("k") }
            try {
                RunRecords.writeAtomically(blocked, "{}")
                fail("expected the write to fail")
            } catch (_: java.io.IOException) {
            }
            assertEquals(listOf("blocked.json"), dir.list()!!.toList())
            assertEquals("k", File(blocked, "keep").readText())

            val kept = File(dir, "kept.json").also { it.writeText("old") }
            RunRecords.writeAtomically(kept, "new")
            assertEquals("new", kept.readText())
            assertEquals(setOf("blocked.json", "kept.json"), dir.list()!!.toSet())
        } finally {
            dir.deleteRecursively()
        }
    }
}
