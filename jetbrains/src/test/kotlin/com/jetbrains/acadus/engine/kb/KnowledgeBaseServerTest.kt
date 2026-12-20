package com.jetbrains.acadus.engine.kb

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.adapters.kb.FakeAcadusKb
import com.jetbrains.acadus.adapters.kb.FakeKbServer
import com.jetbrains.acadus.adapters.kb.KbServerKb
import com.jetbrains.acadus.adapters.kb.KbServers
import com.jetbrains.acadus.settings.AcadusProjectSettings
import com.jetbrains.acadus.settings.AcadusSettings
import com.jetbrains.acadus.settings.KbServerCredentials
import com.jetbrains.acadus.settings.KbServerSettings
import java.io.File
import java.net.ServerSocket
import java.nio.file.Files

/**
 * Connections, subscriptions, and tokens: the multi-tenancy side of the knowledge base service,
 * driven against the fake acadus-kb CLI and a fake org server on a local port.
 */
class KnowledgeBaseServerTest : BasePlatformTestCase() {

    private lateinit var toolDir: File
    private lateinit var fake: FakeAcadusKb
    private lateinit var base: File
    private val extraDirs = mutableListOf<File>()
    private val servers = mutableListOf<FakeKbServer>()
    private var savedExecutable = ""
    private var savedClaude = ""
    private val pat = FakeKbServer.GOOD_TOKEN

    override fun setUp() {
        super.setUp()
        base = File(project.basePath!!)
        savedExecutable = AcadusSettings.getInstance().state.acadusKbExecutablePath
        savedClaude = AcadusSettings.getInstance().state.claudeCliExecutablePath
        useCli(version = "2.0.0")
        AcadusSettings.getInstance().state.knowledgeBaseServers.clear()
        AcadusProjectSettings.getInstance(project).state.apply {
            knowledgeBaseExternalPath = ""
            knowledgeBaseAgentsConnectedPath = ""
            knowledgeBaseAgentsConnectedVersion = ""
            knowledgeBaseConnection = "folder"
            knowledgeBaseCommand = ""
            knowledgeBaseRemoteRoot = ""
            knowledgeBaseServerUrl = ""
            knowledgeBaseServerSlug = ""
        }
        File(base, "literature").deleteRecursively()
        File(base, "CLAUDE.md").delete()
        File(base, ".claude").deleteRecursively()
    }

    override fun tearDown() {
        try {
            servers.forEach { it.close() }
            for (server in AcadusSettings.getInstance().state.knowledgeBaseServers.toList()) KbServerCredentials.storePat(server.url, null)
            AcadusSettings.getInstance().state.knowledgeBaseServers.clear()
            AcadusSettings.getInstance().state.acadusKbExecutablePath = savedExecutable
            AcadusSettings.getInstance().state.claudeCliExecutablePath = savedClaude
            toolDir.deleteRecursively()
            extraDirs.forEach { it.deleteRecursively() }
            File(base, "literature").deleteRecursively()
        } finally {
            super.tearDown()
        }
    }

    private val service get() = KnowledgeBaseService.getInstance(project)
    private val settings get() = AcadusProjectSettings.getInstance(project).state

    private fun useCli(version: String, contribute: Boolean = false) {
        if (this::toolDir.isInitialized) toolDir.deleteRecursively()
        toolDir = Files.createTempDirectory("acadus-kb-tool").toFile()
        fake = FakeAcadusKb(toolDir, version, contribute)
        AcadusSettings.getInstance().state.acadusKbExecutablePath = fake.executable.path
    }

    private fun tempDir(prefix: String) = Files.createTempDirectory(prefix).toFile().also { extraDirs += it }

    private fun server(tokens: Set<String> = setOf(pat)) = FakeKbServer(tokens).also { servers += it }

    /** Signs in to [server] the way the settings page does: a stored token and a listed server. */
    private fun signIn(server: FakeKbServer, token: String = pat) {
        settings.knowledgeBaseServerUrl = server.url
        KbServerCredentials.storePat(server.url, token)
        KbServerSettings.signedIn(server.url, "alice@example.org")
    }

    /** The [KnowledgeBaseException] that [block] must throw. */
    private fun failure(block: () -> Unit): KnowledgeBaseException {
        try {
            block()
        } catch (e: KnowledgeBaseException) {
            return e
        }
        throw AssertionError("expected a KnowledgeBaseException")
    }

    private fun kbs(vararg slugs: String) = slugs.map { KbServerKb(it, it, "shared", "reader") }

    private fun tomlOf(root: File) = File(root, "acadus-kb.toml").readText()

    // --- No server configured ----------------------------------------------------------------

    fun testWithoutAServerEverythingWorksWithTheOldMinimumAndSendsNoToken() {
        useCli(version = "1.1.0")
        val root = service.create(null)

        val plan = service.planSync(null)

        assertEquals(KbConnectionKind.FOLDER, service.connection().kind)
        assertFalse(service.needsServerFeatures())
        assertNull(service.toolProblem())
        assertEquals(2, plan.papers)
        val status = service.status()
        assertTrue(status.present)
        assertEquals(emptyList<KbUpstreamState>(), status.upstreams)
        assertEquals("literature/", status.location)
        assertEquals(File(base, "literature").canonicalPath, root.canonicalPath)
        assertTrue(fake.environments().all { it == "{}" })
    }

    fun testSubscriptionsAndServersNeedTheNewMinimumAndSayWhy() {
        useCli(version = "1.1.0")
        val root = service.create(null)
        assertNull(service.toolProblem())

        File(root, "acadus-kb.toml").appendText("\n[[upstreams]]\nname = \"hax\"\nurl = \"https://kb.example.org/kb/hax\"\n")

        assertTrue(service.needsServerFeatures())
        val problem = service.toolProblem()!!
        assertTrue(problem, problem.contains("2.0.0") && problem.contains("server connection or subscriptions"))
        val failure = failure { service.planSync(null) }
        assertTrue(failure.message!!, failure.message!!.contains("2.0.0"))

        // A server connection needs it too, with no upstream in sight.
        File(root, "acadus-kb.toml").writeText("[kb]\nname = \"x\"\n")
        settings.knowledgeBaseConnection = "server"
        assertTrue(service.toolProblem()!!.contains("2.0.0"))
    }

    // --- Subscriptions and tokens ----------------------------------------------------------------

    fun testSubscribingWritesUpstreamsAndPullHandsTheTokenToTheProcessThroughItsEnvironment() {
        val server = server()
        signIn(server)
        val root = service.create(null)

        val added = service.subscribe(server.url, kbs("hax", "research-commons"))

        val envName = KbServers.tokenEnv(server.url)
        assertEquals(listOf("hax", "research-commons"), added.map { it.name })
        val text = tomlOf(root)
        assertTrue(text, text.contains("[[upstreams]]\nname = \"hax\"\nurl = \"${server.url}/kb/hax\"\ntoken_env = \"$envName\""))
        assertTrue(fake.calls().any { it.contains("\"upstreams\"") })

        val (res, pulls) = service.pull(null, null)

        assertTrue(res.ok)
        assertEquals(listOf("hax" to "pulled", "research-commons" to "pulled"), pulls.map { it.name to it.status })
        val pullEnv = fake.environments().last()
        assertTrue(pullEnv, pullEnv.contains("\"$envName\": \"$pat\""))
        assertTrue(service.status().upstreams.map { it.upstream.name } == listOf("hax", "research-commons"))
        assertSecretStaysOutOfEverythingButTheEnvironment(root)
    }

    private fun assertSecretStaysOutOfEverythingButTheEnvironment(root: File) {
        assertTrue("token in an argument list", fake.calls().none { pat in it })
        assertTrue("token in acadus-kb.toml", pat !in tomlOf(root))
        assertTrue("token in the project settings", pat !in settings.toString())
        assertTrue("token in the IDE settings", AcadusSettings.getInstance().state.knowledgeBaseServers.none { pat in it.url + it.email })
        assertTrue("token in the project folder", base.walkTopDown().filter { it.isFile && it.length() < 1_000_000 && !it.path.contains("/.git/") }
            .none { runCatching { pat in it.readText() }.getOrDefault(false) })
        assertEquals(pat, KbServerCredentials.resolvePat(settings.knowledgeBaseServerUrl))
    }

    fun testNoCallThatDoesNotNeedATokenCarriesOne() {
        val server = server()
        signIn(server)
        service.create(null)
        service.subscribe(server.url, kbs("hax"))

        service.planSync(null)
        service.probe()

        // Only pull, contribute, and the local web server get the environment variable.
        assertTrue(fake.environments().none { pat in it })
    }

    fun testSubscribingTwiceAddsNothingAndUnsubscribingRemovesTheEntry() {
        val server = server()
        signIn(server)
        val root = service.create(null)
        service.subscribe(server.url, kbs("hax", "research-commons"))

        assertEquals(emptyList<KbUpstream>(), service.subscribe(server.url, kbs("hax")))
        service.unsubscribe(listOf("hax"))

        assertEquals(listOf("research-commons"), KbUpstreams.parse(tomlOf(root)).map { it.name })
        assertEquals(listOf("research-commons"), service.subscriptionsOn(server.url).map { it.name })
    }

    fun testAChangeAcadusKbRefusesIsUndone() {
        val server = server()
        signIn(server)
        val root = service.create(null)
        val before = tomlOf(root)

        val failure = failure { service.subscribe(server.url, kbs("hax", "reject-me")) }

        assertTrue(failure.message!!, failure.message!!.contains("was undone"))
        assertEquals(before, tomlOf(root))
    }

    fun testASubscriptionToAPlainHttpRemoteServerIsRefused() {
        service.create(null)

        val failure = failure { service.subscribe("http://kb.example.org", kbs("hax")) }

        assertTrue(failure.message!!, failure.message!!.contains("plain http"))
    }

    fun testPullNeedsASignInForTheServerTheSubscriptionComesFrom() {
        service.create(null)
        File(service.root(), "acadus-kb.toml").appendText("\n[[upstreams]]\nname = \"hax\"\nurl = \"https://kb.example.org/kb/hax\"\ntoken_env = \"ACADUS_PAT_KB_EXAMPLE_ORG\"\n")

        val failure = failure { service.pull(null, null) }

        assertTrue(failure.message!!, failure.message!!.contains("not signed in to https://kb.example.org"))
        assertTrue(fake.calls().none { it.contains("\"pull\"") })
    }

    fun testAnExpiredOrRevokedTokenIsFlaggedAndKept() {
        val server = server(tokens = emptySet())
        settings.knowledgeBaseServerUrl = server.url
        KbServerCredentials.storePat(server.url, "acadus_pat_0000000000aa_expired")
        KbServerSettings.signedIn(server.url, "alice@example.org")

        val failure = failure { KbServerSession.me(server.url) }

        assertTrue(failure.message!!, failure.message!!.contains("expired or been revoked") && failure.message!!.contains("My tokens"))
        assertTrue(KbServerSettings.isRejected(server.url))
        assertEquals("the stored token stays until the user replaces it", "acadus_pat_0000000000aa_expired", KbServerCredentials.resolvePat(server.url))
        assertTrue(service.hostedKbs().isEmpty())
    }

    fun testANewTokenClearsTheRejectedFlag() {
        val server = server(tokens = setOf("acadus_pat_1111111111bb_fresh"))
        KbServerCredentials.storePat(server.url, "acadus_pat_0000000000aa_expired")
        KbServerSettings.markRejected(server.url)
        assertTrue(KbServerSettings.isRejected(server.url))

        KbServerCredentials.storePat(server.url, "acadus_pat_1111111111bb_fresh")
        val me = KbServerSession.me(server.url)

        assertEquals("alice@example.org", me.email)
        assertFalse(KbServerSettings.isRejected(server.url))
    }

    fun testAServerThatIsDownIsNotMistakenForARejectedToken() {
        val port = ServerSocket(0).use { it.localPort }
        val url = "http://127.0.0.1:$port"
        KbServerCredentials.storePat(url, pat)
        KbServerSettings.signedIn(url, "alice@example.org")

        val failure = failure { KbServerSession.me(url) }

        assertTrue(failure.message!!, failure.message!!.startsWith("Could not reach $url"))
        assertFalse(KbServerSettings.isRejected(url))
    }

    fun testAPullThatTheServerRefusesFlagsItAndTheNextGoodPullClearsIt() {
        val server = server()
        signIn(server)
        service.create(null)
        service.subscribe(server.url, kbs("hax"))

        fake.pullMode("stale401")
        val (refused, pulls) = service.pull(null, null)
        assertFalse(refused.ok)
        assertEquals("stale", pulls.single().status)
        assertTrue(KbServerSettings.isRejected(server.url))
        assertEquals(pat, KbServerCredentials.resolvePat(server.url))

        fake.pullMode("ok")
        assertTrue(service.pull("hax", null).first.ok)
        assertFalse(KbServerSettings.isRejected(server.url))
    }

    fun testAnOfflinePullIsNotARejection() {
        val server = server()
        signIn(server)
        service.create(null)
        service.subscribe(server.url, kbs("hax"))

        fake.pullMode("offline")
        val (res, pulls) = service.pull(null, null)

        assertFalse(res.ok)
        assertEquals("offline", pulls.single().status)
        assertFalse(KbServerSettings.isRejected(server.url))
    }

    fun testTwoPersonalKnowledgeBasesCanSubscribeToTheSameSharedOne() {
        // Two projects would each hold one personal knowledge base; the project fixture has one, so
        // the same project is pointed at two folders in turn. What they share is the server entry
        // and the one stored token, and what they keep apart is their own acadus-kb.toml.
        val server = server()
        signIn(server)
        val first = service.create(null)
        val second = tempDir("second-kb").also { File(it, "acadus-kb.toml").writeText("[kb]\nname = \"Second\"\n") }

        service.subscribe(server.url, kbs("hax"))
        val envFirst = service.tokenEnvironment()
        service.link(second)
        assertEquals(emptyList<KbUpstream>(), service.upstreams())
        service.subscribe(server.url, kbs("hax", "research-commons"))
        val envSecond = service.tokenEnvironment()
        service.pull(null, null)
        settings.knowledgeBaseExternalPath = ""
        service.pull(null, null)

        assertEquals(listOf("hax"), KbUpstreams.parse(tomlOf(first)).map { it.name })
        assertEquals(listOf("hax", "research-commons"), KbUpstreams.parse(tomlOf(second)).map { it.name })
        assertEquals(mapOf(KbServers.tokenEnv(server.url) to pat), envFirst)
        assertEquals(envFirst, envSecond)
        assertEquals(1, AcadusSettings.getInstance().state.knowledgeBaseServers.size)
        val pullEnvs = fake.environments().filter { pat in it }
        assertEquals(2, pullEnvs.size)
        assertTrue("token in an argument list", fake.calls().none { pat in it })
    }

    fun testTheTokenIsOnlyEverPassedForAServerTheUserSignedInTo() {
        val server = server()
        signIn(server)
        val root = service.create(null)
        File(root, "acadus-kb.toml").appendText(
            "\n[[upstreams]]\nname = \"mine\"\nurl = \"${server.url}/kb/hax\"\ntoken_env = \"MINE\"\n" +
                "\n[[upstreams]]\nname = \"theirs\"\nurl = \"https://evil.example.org/kb/hax\"\ntoken_env = \"THEIRS\"\n" +
                "\n[[upstreams]]\nname = \"folder\"\npath = \"../x\"\ntoken_env = \"FOLDER\"\n"
        )

        assertEquals(mapOf("MINE" to pat), service.tokenEnvironment())
    }

    // --- Command connection ----------------------------------------------------------------

    fun testACommandConnectionRunsTheCliThroughItsPrefix() {
        useCli(version = "1.1.0")
        val via = fake.via()
        settings.knowledgeBaseConnection = "command"
        settings.knowledgeBaseCommand = "\"${via.path}\""
        settings.knowledgeBaseRemoteRoot = "/kb"

        val status = service.status()
        val plan = service.planSync(null)

        assertTrue(status.present)
        assertEquals(KbConnectionKind.COMMAND, status.connection.kind)
        assertEquals("1.1.0", service.tool().version)
        assertEquals(listOf(via.path), service.tool().prefix)
        assertEquals(2, plan.papers)
        assertEquals("acadus-kb --kb /kb -q sync --plan", fake.viaCalls().last())
        assertEquals("[\"--kb\", \"/kb\", \"-q\", \"sync\", \"--plan\"]", fake.calls().last())
        assertTrue(service.probe().ok)
    }

    fun testACommandConnectionRefusesWhatNeedsAFolderOrALocalFile() {
        useCli(version = "1.1.0")
        settings.knowledgeBaseConnection = "command"
        settings.knowledgeBaseCommand = fake.via().path
        settings.knowledgeBaseRemoteRoot = "/kb"
        val local = File(base, "paper.pdf").also { it.writeText("%PDF") }
        try {
            assertTrue(failure { service.add(listOf(local.path), null) }.message!!.contains("cannot read files from this machine"))
            assertTrue(failure { service.webServer() }.message!!.contains("no web UI"))
            assertTrue(failure { service.create(null) }.message!!.contains("command connection"))
            assertTrue(failure { service.connectAgents(null) }.message!!.contains("docker"))
        } finally {
            local.delete()
        }
        assertTrue(fake.calls().none { it.contains("\"add\"") })
    }

    fun testACommandConnectionWithoutAPrefixIsNotConfigured() {
        settings.knowledgeBaseConnection = "command"

        assertFalse(service.status().present)
        assertNotNull(service.tool().problem())
    }

    // --- Server connection ----------------------------------------------------------------

    fun testAServerConnectionNeedsNoFolderAndOpensTheHostedKnowledgeBase() {
        val server = server()
        signIn(server)
        settings.knowledgeBaseConnection = "server"
        settings.knowledgeBaseServerSlug = "hax"

        val status = service.status()
        val hosted = service.defaultHosted()!!

        assertTrue(status.present)
        assertEquals("${server.url}/kb/hax", status.location)
        assertEquals(KbConnectionKind.SERVER, status.connection.kind)
        assertEquals(hosted, service.hostedKbs().single())
        assertEquals(pat, service.hostedAccess(hosted))
        assertTrue(failure { service.sync(null) }.message!!.contains("hosted on a server"))
        assertTrue(failure { service.link(base) }.message!!.contains("server connection"))
    }

    fun testAHostedKnowledgeBaseTheTokenCannotReadIsSaidSo() {
        val server = server()
        signIn(server)

        val failure = failure { service.hostedAccess(HostedKb(server.url, "secret-kb", "secret-kb")) }

        assertTrue(failure.message!!, failure.message!!.contains("cannot read 'secret-kb'"))
    }

    fun testAHostedKnowledgeBaseWithARefusedTokenFlagsTheServer() {
        val server = server(tokens = emptySet())
        signIn(server, "acadus_pat_0000000000aa_expired")

        val failure = failure { service.hostedAccess(HostedKb(server.url, "hax", "hax")) }

        assertTrue(failure.message!!, failure.message!!.contains("rejected the access token"))
        assertTrue(KbServerSettings.isRejected(server.url))
    }

    fun testSubscribedHostedKnowledgeBasesAreOpenable() {
        val server = server()
        signIn(server)
        val root = service.create(null)
        service.subscribe(server.url, kbs("hax"))

        val hosted = service.hostedKbs().single()

        assertEquals(HostedKb(server.url, "hax", "hax"), hosted)
        assertEquals("${server.url}/kb/hax", hosted.url)
        assertNotNull(root)
    }

    fun testHostedAgentsAreRegisteredWithAVariableNameNotTheToken() {
        val server = server()
        signIn(server)
        settings.knowledgeBaseConnection = "server"
        settings.knowledgeBaseServerSlug = "hax"
        val claude = File(toolDir, "claude")
        claude.writeText("#!/bin/sh\necho \"\$@\" >> \"${toolDir.path}/claude.log\"\n")
        claude.setExecutable(true)
        AcadusSettings.getInstance().state.claudeCliExecutablePath = claude.path

        val steps = service.connectAgents(null)

        val log = File(toolDir, "claude.log").readText()
        val env = KbServers.tokenEnv(server.url)
        assertTrue(log, log.contains("mcp add --scope local --transport http acadus-kb ${server.url}/kb/hax/mcp --header Authorization: Bearer \${$env}"))
        assertFalse("token on the claude command line", log.contains(pat))
        assertFalse(steps.joinToString().contains(pat))
        assertTrue(service.status().agentsConnected)
    }

    // --- Contribute ----------------------------------------------------------------

    fun testContributeSaysSoWhenTheInstalledAcadusKbHasNoSuchCommand() {
        service.create(null)

        assertFalse(service.contributeSupported())
        val failure = failure { service.contribute("paper", "x2024y-abc", "hax", false) }

        assertTrue(failure.message!!, failure.message!!.contains("does not have the `contribute` command"))
        assertTrue(fake.calls().none { it.startsWith("[\"--kb\"") && it.contains("\"contribute\"") })
    }

    fun testContributeRunsTheCommandWithTheTokenInTheEnvironment() {
        useCli(version = "2.0.0", contribute = true)
        val server = server()
        signIn(server)
        service.create(null)
        service.subscribe(server.url, kbs("hax"))

        assertTrue(service.contributeSupported())
        val res = service.contribute("paper", "x2024y-abc", "hax", teamNotes = true)

        assertTrue(res.ok)
        val call = fake.calls().last()
        assertTrue(call, call.endsWith("\"contribute\", \"paper\", \"x2024y-abc\", \"--to\", \"hax\", \"--team-notes\"]"))
        assertTrue(fake.environments().last().contains(pat))
        assertTrue(fake.calls().none { pat in it })
    }

    fun testContributeChecksItsArguments() {
        useCli(version = "2.0.0", contribute = true)
        val server = server()
        signIn(server)
        service.create(null)
        service.subscribe(server.url, kbs("hax"))

        assertTrue(failure { service.contribute("mapping", "x", "hax", false) }.message!!.contains("'paper' or a 'concept'"))
        assertTrue(failure { service.contribute("paper", "x", "other", false) }.message!!.contains("does not subscribe to 'other'"))
    }
}
