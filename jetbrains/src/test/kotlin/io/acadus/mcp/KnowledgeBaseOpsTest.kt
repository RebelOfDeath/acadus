package io.acadus.mcp

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import io.acadus.adapters.kb.FakeAcadusKb
import io.acadus.adapters.kb.FakeKbServer
import io.acadus.adapters.kb.KbServerKb
import io.acadus.engine.kb.KnowledgeBaseService
import io.acadus.settings.AcadusProjectSettings
import io.acadus.settings.AcadusSettings
import io.acadus.settings.KbServerCredentials
import io.acadus.settings.KbServerSettings
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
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
            knowledgeBaseConnection = "folder"
            knowledgeBaseServerUrl = ""
        }
        AcadusSettings.getInstance().state.knowledgeBaseServers.clear()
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

    fun testCreateWorksWithoutAnAcadusProject() {
        val result = KnowledgeBaseOps(project).create(null)

        assertTrue(result.knowledgeBase.present)
        assertFalse(File(base, ".acadus/manifest.yaml").exists())
    }

    fun testLinkWorksWithoutAnAcadusProject() {
        // Outside the project: the light project's own folder is in memory, so its acadus.conf cannot be written.
        val papers = File(toolDir, "papers").apply { mkdirs() }
        File(papers, "acadus-kb.toml").writeText("[kb]\nname = \"p\"\n")

        val result = KnowledgeBaseOps(project).link(papers.path, null)

        assertTrue(result.knowledgeBase.present)
        assertFalse(File(base, ".acadus/manifest.yaml").exists())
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

    // --- Servers, subscriptions, pull, contribute ---------------------------------------------

    /** A fake acadus-kb [version] and a signed-in fake server; the personal knowledge base is created and subscribed to "hall". */
    private fun subscribed(server: FakeKbServer, version: String = "2.0.0", contribute: Boolean = false): FakeAcadusKb {
        val fake = FakeAcadusKb(File(toolDir, "v$version$contribute").also { it.mkdirs() }, version, contribute)
        AcadusSettings.getInstance().state.acadusKbExecutablePath = fake.executable.path
        AcadusProjectSettings.getInstance(project).state.knowledgeBaseServerUrl = server.url
        KbServerCredentials.storePat(server.url, FakeKbServer.GOOD_TOKEN)
        KbServerSettings.signedIn(server.url, "alice@example.org")
        val kb = KnowledgeBaseService.getInstance(project)
        kb.create(null)
        kb.subscribe(server.url, listOf(KbServerKb("hall", "HALL", "shared", "reader")))
        return fake
    }

    private fun signOut(server: FakeKbServer) {
        KbServerCredentials.storePat(server.url, null)
        AcadusSettings.getInstance().state.knowledgeBaseServers.clear()
    }

    fun testStatusWithoutAServerReportsAFolderAndNothingElse() {
        KnowledgeBaseService.getInstance(project).create(null)

        val status = KnowledgeBaseOps(project).status()

        assertEquals("folder", status.connection)
        assertEquals("literature/", status.connectionDetail)
        assertTrue(status.upstreams.isEmpty())
        assertNull(status.server)
        assertNull(status.canContribute)
    }

    fun testStatusReportsTheConnectionTheUpstreamsAndTheServerWithoutTheToken() {
        FakeKbServer().use { server ->
            subscribed(server)
            try {
                val status = KnowledgeBaseOps(project).status()

                assertEquals("folder", status.connection)
                val upstream = status.upstreams.single()
                assertEquals("hall", upstream.name)
                assertEquals("${server.url}/kb/hall", upstream.source)
                assertTrue(upstream.hosted)
                assertNull(upstream.pulledAt)
                assertEquals(server.url, status.server!!.url)
                assertTrue(status.server!!.signedIn)
                assertFalse(status.server!!.tokenRejected)
                assertEquals("alice@example.org", status.server!!.account)
                assertTrue(status.nextSteps.toString(), status.nextSteps.any { it.contains("acadus_kb_pull") })
                assertFalse("token in the status", Json.encodeToString(status).contains(FakeKbServer.GOOD_TOKEN))
            } finally {
                signOut(server)
            }
        }
    }

    fun testStatusSaysSoWhenTheServerRefusedTheToken() {
        FakeKbServer().use { server ->
            subscribed(server)
            try {
                KbServerSettings.markRejected(server.url)

                val status = KnowledgeBaseOps(project).status()

                assertTrue(status.server!!.tokenRejected)
                assertTrue(status.nextSteps.toString(), status.nextSteps.any { it.contains("rejected the stored access token") })
            } finally {
                signOut(server)
            }
        }
    }

    fun testASubscribingProjectNeedsTheNewAcadusKbAndStatusSaysWhich() {
        FakeKbServer().use { server ->
            subscribed(server)
            try {
                val old = FakeAcadusKb(File(toolDir, "old").also { it.mkdirs() }, "1.1.0")
                AcadusSettings.getInstance().state.acadusKbExecutablePath = old.executable.path

                val status = KnowledgeBaseOps(project).status()

                assertTrue(status.acadusKbProblem, status.acadusKbProblem!!.contains("2.0.0"))
            } finally {
                signOut(server)
            }
        }
    }

    fun testPullReportsEachSubscription() {
        FakeKbServer().use { server ->
            val fake = subscribed(server)
            try {
                val ok = KnowledgeBaseOps(project).pull(null, null)

                assertTrue(ok.success)
                assertEquals(listOf("hall"), ok.upstreams.map { it.name })
                assertEquals("pulled", ok.upstreams.single().status)
                assertTrue(fake.environments().last().contains(FakeKbServer.GOOD_TOKEN))

                fake.pullMode("stale401")
                val refused = KnowledgeBaseOps(project).pull("hall", null)
                assertFalse(refused.success)
                assertTrue(refused.message, refused.message.contains("hall: stale"))
            } finally {
                signOut(server)
            }
        }
    }

    fun testPullWithoutSubscriptionsExplainsHowToSubscribe() {
        KnowledgeBaseService.getInstance(project).create(null)

        val failure = assertThrows(AcadusToolException::class.java) { KnowledgeBaseOps(project).pull(null, null) }

        assertNotNull(failure)
    }

    fun testContributeReportsThatTheInstalledAcadusKbHasNoSuchCommand() {
        FakeKbServer().use { server ->
            val fake = subscribed(server, contribute = false)
            try {
                val res = KnowledgeBaseOps(project).contribute("paper", "x2024y-abc", "hall", false, null)

                assertFalse(res.success)
                assertFalse(res.supported)
                assertTrue(res.message, res.message.contains("does not have the `contribute` command"))
                assertTrue(fake.calls().none { it.contains("\"contribute\"") && !it.contains("--help") })
                assertEquals(false, KnowledgeBaseOps(project).status().canContribute)
            } finally {
                signOut(server)
            }
        }
    }

    fun testContributeSendsAPaperWhenTheCommandExists() {
        FakeKbServer().use { server ->
            val fake = subscribed(server, contribute = true)
            try {
                val res = KnowledgeBaseOps(project).contribute("paper", "x2024y-abc", "hall", false, null)

                assertTrue(res.message, res.success)
                assertTrue(res.supported)
                assertTrue(fake.calls().last().endsWith("\"contribute\", \"paper\", \"x2024y-abc\", \"--to\", \"hall\"]"))
                assertEquals(true, KnowledgeBaseOps(project).status().canContribute)
            } finally {
                signOut(server)
            }
        }
    }
}
