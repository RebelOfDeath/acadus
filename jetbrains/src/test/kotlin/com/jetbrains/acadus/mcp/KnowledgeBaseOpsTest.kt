package com.jetbrains.acadus.mcp

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.adapters.kb.FakeAcadusKb
import com.jetbrains.acadus.settings.AcadusProjectSettings
import com.jetbrains.acadus.settings.AcadusSettings
import java.io.File
import java.nio.file.Files

class KnowledgeBaseOpsTest : BasePlatformTestCase() {

    private lateinit var toolDir: File
    private lateinit var base: File
    private var savedExecutable = ""

    override fun setUp() {
        super.setUp()
        toolDir = Files.createTempDirectory("acadus-kb-ops").toFile()
        savedExecutable = AcadusSettings.getInstance().state.acadusKbExecutablePath
        AcadusSettings.getInstance().state.acadusKbExecutablePath = FakeAcadusKb(toolDir).executable.path
        base = File(project.basePath!!)
        AcadusProjectSettings.getInstance(project).state.apply {
            knowledgeBaseExternalPath = ""
            knowledgeBaseAgentsConnectedPath = ""
        }
        File(base, "literature").deleteRecursively()
        File(base, ".acadus").deleteRecursively()
    }

    override fun tearDown() {
        try {
            AcadusSettings.getInstance().state.acadusKbExecutablePath = savedExecutable
            toolDir.deleteRecursively()
            File(base, ".acadus").deleteRecursively()
        } finally {
            super.tearDown()
        }
    }

    fun testRoutesMatchTheWebUi() {
        assertEquals("", KnowledgeBaseOps.route("view", ""))
        assertEquals("review", KnowledgeBaseOps.route("view", "review"))
        assertEquals("paper/pan2024lost-crf7kd", KnowledgeBaseOps.route("paper", "pan2024lost-crf7kd#c3"))
        assertEquals("concept/trust-calibration", KnowledgeBaseOps.route("concept", "trust-calibration"))
        assertRouteRejected("view", "settings")
        assertRouteRejected("author", "x")
    }

    // Outside any test* method: JUnit 3 would otherwise collect the lambda as a test.
    private fun assertRouteRejected(kind: String, id: String) {
        assertThrows(AcadusToolException::class.java) { KnowledgeBaseOps.route(kind, id) }
    }

    fun testStatusWithoutAKnowledgeBaseSaysHowToStartOne() {
        val status = KnowledgeBaseOps(project).status()

        assertFalse(status.present)
        assertEquals("literature/", status.path)
        assertEquals("1.1.0", status.acadusKbVersion)
        assertTrue(status.nextSteps.single(), status.nextSteps.single().contains("acadus_kb_create"))
    }

    fun testCreateNeedsAnAcadusProject() {
        assertThrows(AcadusToolException::class.java) { KnowledgeBaseOps(project).create(null) }
    }

    fun testCreateConnectsAgentsAndPointsAtTheKnowledgeBaseServer() {
        File(base, ".acadus").mkdirs()

        val result = KnowledgeBaseOps(project).create(null)

        assertNull(result.agentError)
        assertTrue(result.knowledgeBase.present)
        assertTrue(result.knowledgeBase.agentsConnected)
        assertTrue(result.knowledgeBase.nextSteps.single().contains("'acadus-kb' MCP server"))
    }

    fun testPlansNeedAKnowledgeBase() {
        assertThrows(AcadusToolException::class.java) { KnowledgeBaseOps(project).planSync(null) }
    }
}
