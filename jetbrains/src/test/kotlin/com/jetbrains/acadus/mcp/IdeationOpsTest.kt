package com.jetbrains.acadus.mcp

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.adapters.kb.FakeAcadusKb
import com.jetbrains.acadus.model.ArtifactDecl
import com.jetbrains.acadus.model.ArtifactKind
import com.jetbrains.acadus.model.RunRecord
import com.jetbrains.acadus.settings.AcadusProjectSettings
import com.jetbrains.acadus.settings.AcadusSettings
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.nio.file.Files

class IdeationOpsTest : BasePlatformTestCase() {

    private lateinit var toolDir: File
    private lateinit var base: File
    private var savedExecutable = ""
    private val ideaId = "idea-trust-calibration-probe-k3x5q2"
    private val runId = "calibration-2026-10-19T09-14-22-481"

    override fun setUp() {
        super.setUp()
        toolDir = Files.createTempDirectory("acadus-ideation-ops").toFile()
        savedExecutable = AcadusSettings.getInstance().state.acadusKbExecutablePath
        base = File(project.basePath!!)
        AcadusProjectSettings.getInstance(project).state.apply {
            knowledgeBaseExternalPath = ""
            knowledgeBaseAgentsConnectedPath = ""
            knowledgeBaseConnection = "folder"
            knowledgeBaseCommand = ""
            knowledgeBaseServerUrl = ""
        }
        File(base, "literature").deleteRecursively()
        File(base, ".acadus").deleteRecursively()
        File(base, ".acadus/runs").mkdirs()
        File(base, ".acadus/runs/$runId.json").writeText(Json { encodeDefaults = true }.encodeToString(record()))
    }

    override fun tearDown() {
        try {
            AcadusSettings.getInstance().state.acadusKbExecutablePath = savedExecutable
            AcadusProjectSettings.getInstance(project).state.knowledgeBaseConnection = "folder"
            toolDir.deleteRecursively()
            File(base, ".acadus").deleteRecursively()
            File(base, "literature").deleteRecursively()
        } finally {
            super.tearDown()
        }
    }

    private fun record(exit: Int = 0, tests: List<com.jetbrains.acadus.model.ProducerTest> = emptyList()) = RunRecord(
        producerId = "calibration",
        script = "scripts/calibration.py",
        inputs = listOf("data/sessions.csv"),
        artifacts = listOf(ArtifactDecl("calibration_plot", ArtifactKind.FIGURE, "out/calibration.png")),
        exitCode = exit,
        timestamp = "2026-10-19T09:14:22.481Z",
        durationMs = 8120,
        runId = runId,
        inputsHash = "sha256:9f2b",
        outputsHash = mapOf("calibration_plot" to "sha256:77aa"),
        producedAtCommit = "3f1c9a7b52e04d8a6c1f90b3e7d2a4c58b6e0f19",
        producedAt = "2026-10-19T09:14:30.002Z",
        tests = tests
    )

    /** A fake acadus-kb and a knowledge base folder it made. */
    private fun withKnowledgeBase(ideation: Boolean = true): FakeAcadusKb {
        val fake = FakeAcadusKb(File(toolDir, "kb$ideation").also { it.mkdirs() }, "2.0.0", ideation = ideation)
        AcadusSettings.getInstance().state.acadusKbExecutablePath = fake.executable.path
        File(base, "literature").mkdirs()
        File(base, "literature/acadus-kb.toml").writeText("[kb]\nname = \"t\"\n")
        return fake
    }

    private fun lastCall(fake: FakeAcadusKb): List<String> =
        Json.parseToJsonElement(fake.calls().last()).jsonArray.map { it.jsonPrimitive.content }

    fun testExportRunWritesTheFileAndSummarizesIt() {
        val info = IdeationOps(project).exportRun(runId)

        assertEquals(".acadus/exports/$runId.json", info.path)
        assertTrue(File(base, info.path).isFile)
        assertEquals("acadus-run/2", info.format)
        assertEquals("finished", info.state)
        assertEquals("calibration", info.producerId)
        assertEquals(runId, info.runId)
        assertTrue(info.succeeded)
        assertEquals(listOf("calibration_plot"), info.artifacts)
        assertEquals("3f1c9a7b52e04d8a6c1f90b3e7d2a4c58b6e0f19", info.commit)
        assertTrue(info.tests.isEmpty())
    }

    fun testExportRunRefusesAnUnknownRunWithTheReason() {
        try {
            IdeationOps(project).exportRun("nope-1")
            fail("expected a tool error")
        } catch (e: AcadusToolException) {
            assertTrue(e.message, "No run" in e.message!!)
        }
    }

    fun testExportRunNeedsAnAcadusProject() {
        File(base, ".acadus").deleteRecursively()
        assertThrows(AcadusToolException::class.java) { IdeationOps(project).exportRun(runId) }
    }

    fun testRecordResultExportsAndRunsTheCliWithTheRightArguments() {
        val fake = withKnowledgeBase()

        val res = IdeationOps(project).recordResult(runId, "Supports", " Calibration error fell by a third. ", "$ideaId@1", null)

        assertTrue(res.message, res.success)
        assertTrue(res.supported)
        assertEquals("result-fake-nk2cvj", res.resultId)
        assertTrue(res.next, res.next!!.contains("acadus_discuss_result") && res.next!!.contains("result-fake-nk2cvj"))
        assertEquals(".acadus/exports/$runId.json", res.exportPath)
        assertTrue(res.acadusKbResult!!, "\"status_proposal\"" in res.acadusKbResult!!)
        val call = lastCall(fake)
        assertEquals("--kb", call[0])
        assertEquals(File(base, "literature").canonicalPath, File(call[1]).canonicalPath)
        assertEquals("-q", call[2])
        assertEquals(
            listOf(
                "ideation", "result", "add", "--run=" + File(base, ".acadus/exports/$runId.json").path,
                "--outcome=supports", "--statement=Calibration error fell by a third.", "--tests=$ideaId@1"
            ),
            call.drop(3)
        )
        assertTrue(File(base, ".acadus/exports/$runId.json").isFile)
    }

    fun testRecordResultSendsTheVersion2ExportWhenAcadusKbReadsIt() {
        val fake = withKnowledgeBase()

        val res = IdeationOps(project).recordResult(runId, "supports", "S", "$ideaId@1", null)

        assertTrue(res.message, res.success)
        assertEquals("acadus-run/2", res.exportFormat)
        assertEquals(listOf("acadus-run/2"), fake.exportFormats())
    }

    fun testRecordResultFallsBackToVersion1ForAnAcadusKbThatDoesNotKnowVersion2() {
        val dir = File(toolDir, "old").also { it.mkdirs() }
        val fake = FakeAcadusKb(dir, "2.0.0", runExport2 = false)
        AcadusSettings.getInstance().state.acadusKbExecutablePath = fake.executable.path
        File(base, "literature").mkdirs()
        File(base, "literature/acadus-kb.toml").writeText("[kb]\nname = \"t\"\n")

        val res = IdeationOps(project).recordResult(runId, "supports", "S", "$ideaId@1", null)

        assertTrue(res.message, res.success)
        assertEquals("acadus-run/1", res.exportFormat)
        assertEquals(listOf("acadus-run/2", "acadus-run/1"), fake.exportFormats())
        assertEquals("acadus-run/1", Json.parseToJsonElement(File(base, res.exportPath!!).readText()).jsonObject["format"]!!.jsonPrimitive.content)
    }

    fun testAnotherFailureIsNotRetriedAsVersion1() {
        val fake = withKnowledgeBase()

        val res = IdeationOps(project).recordResult(runId, "supports", "FAIL please", "", null)

        assertFalse(res.success)
        assertEquals("acadus-run/2", res.exportFormat)
        assertEquals(listOf("acadus-run/2"), fake.exportFormats())
    }

    fun testAnExplicitVersionIsUsedAsGivenAndNotRetried() {
        val fake = withKnowledgeBase()

        val res = IdeationOps(project).recordResult(runId, "supports", "S", "$ideaId@1", null, com.jetbrains.acadus.engine.ExportVersion.V1)

        assertTrue(res.message, res.success)
        assertEquals(listOf("acadus-run/1"), fake.exportFormats())
        assertEquals("acadus-run/1", IdeationOps(project).exportRun(runId, com.jetbrains.acadus.engine.ExportVersion.V1).format)
    }

    fun testRecordResultWithoutTestsLeavesTheFlagOutAndUsesTheRecordsDeclaration() {
        val fake = withKnowledgeBase()
        writeRecord(record(tests = listOf(com.jetbrains.acadus.model.ProducerTest(null, ideaId, 3))))

        val res = IdeationOps(project).recordResult(runId, "mixed", "Unclear.", "", null)

        assertTrue(res.message, res.success)
        assertTrue(lastCall(fake).none { it.startsWith("--tests") })
        // The fake took the idea version from the export's tests, which the record carried.
        assertTrue(res.acadusKbResult!!, "\"tests_ref\": \"$ideaId@3\"" in res.acadusKbResult!!)
    }

    private fun writeRecord(rec: RunRecord) {
        File(base, ".acadus/runs/$runId.json").writeText(Json { encodeDefaults = true }.encodeToString(rec))
    }

    fun testStatementsThatStartWithADashReachTheCliIntact() {
        val fake = withKnowledgeBase()
        writeRecord(record(tests = listOf(com.jetbrains.acadus.model.ProducerTest(null, ideaId, 1))))
        for (statement in listOf("-0.3 on the error", "--x", "-")) {
            val res = IdeationOps(project).recordResult(runId, "supports", statement, "", null)

            assertTrue("$statement: ${res.message}", res.success)
            assertEquals(statement, fake.lastStatement())
            assertTrue(lastCall(fake).contains("--statement=$statement"))
        }
    }

    fun testTheLongFormOfTestsIsPassedAsGiven() {
        val fake = withKnowledgeBase()
        val long = "acadus-kb:kb-2v1a5886hregby94f0xway64b8/$ideaId@2"

        val res = IdeationOps(project).recordResult(runId, "supports", "S", long, null)

        assertTrue(res.message, res.success)
        assertTrue(lastCall(fake).contains("--tests=$long"))
    }

    fun testTheConfirmationNamesTheIdeaVersionsAndTheProposal() {
        writeRecord(record(tests = listOf(com.jetbrains.acadus.model.ProducerTest(null, ideaId, 3))))
        val ops = IdeationOps(project)

        val fromRecord = ops.confirmationDetails(runId, "supports", "It held.", "")
        val given = ops.confirmationDetails(runId, "supports", "It held.", "$ideaId@5")

        assertTrue(fromRecord, "$ideaId@3" in fromRecord && "status proposal for a person to decide" in fromRecord && "It held." in fromRecord)
        assertTrue(given, "$ideaId@5" in given && "$ideaId@3" !in given)
        try {
            ops.confirmationDetails("nope-1", "supports", "S", "")
            fail("an unknown run is refused before anything is asked")
        } catch (e: AcadusToolException) {
            assertTrue(e.message, "No run" in e.message!!)
        }
    }

    fun testAFailureOfTheCliIsReportedWithItsReason() {
        withKnowledgeBase()

        val res = IdeationOps(project).recordResult(runId, "supports", "FAIL please", "", null)

        assertFalse(res.success)
        assertTrue(res.supported)
        assertTrue(res.message, "the run did not pass" in res.message)
        assertNull(res.resultId)
    }

    fun testCommandAndServerConnectionsAreNotSupportedAndNothingIsWritten() {
        val fake = withKnowledgeBase()
        for (kind in listOf("command", "server")) {
            AcadusProjectSettings.getInstance(project).state.knowledgeBaseConnection = kind

            val res = IdeationOps(project).recordResult(runId, "supports", "S", "", null)

            assertFalse(kind, res.success)
            assertFalse(kind, res.supported)
            assertTrue(res.message, kind in res.message && "local folder" in res.message)
        }
        assertFalse(File(base, ".acadus/exports/$runId.json").exists())
        assertTrue(fake.calls().none { "result" in it })
    }

    fun testAnAcadusKbWithoutIdeationIsNotSupported() {
        val fake = withKnowledgeBase(ideation = false)

        val res = IdeationOps(project).recordResult(runId, "supports", "S", "", null)

        assertFalse(res.supported)
        assertTrue(res.message, "ideation" in res.message && "uv tool upgrade" in res.message)
        assertTrue(fake.calls().none { it.contains("\"result\"") })
    }

    fun testArgumentsAreChecked() {
        withKnowledgeBase()
        val ops = IdeationOps(project)
        assertThrows(AcadusToolException::class.java) { ops.recordResult(runId, "great", "S", "", null) }
        assertThrows(AcadusToolException::class.java) { ops.recordResult(runId, "supports", "  ", "", null) }
        assertThrows(AcadusToolException::class.java) { ops.recordResult(runId, "supports", "S", "--evil@1", null) }
        assertThrows(AcadusToolException::class.java) { ops.recordResult(runId, "supports", "S", "$ideaId@0", null) }
    }

    fun testMissingKnowledgeBaseFolderIsAToolError() {
        val fake = FakeAcadusKb(File(toolDir, "none").also { it.mkdirs() }, "2.0.0")
        AcadusSettings.getInstance().state.acadusKbExecutablePath = fake.executable.path

        assertThrows(AcadusToolException::class.java) { IdeationOps(project).recordResult(runId, "supports", "S", "", null) }
    }
}
