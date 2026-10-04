package com.jetbrains.acadus.engine.kb

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.adapters.kb.FakeAcadusKb
import com.jetbrains.acadus.settings.AcadusProjectSettings
import com.jetbrains.acadus.settings.AcadusSettings
import java.io.File
import java.nio.file.Files

class KnowledgeBaseServiceTest : BasePlatformTestCase() {

    private lateinit var toolDir: File
    private lateinit var fake: FakeAcadusKb
    private lateinit var base: File
    private var savedExecutable = ""

    override fun setUp() {
        super.setUp()
        toolDir = Files.createTempDirectory("acadus-kb-tool").toFile()
        fake = FakeAcadusKb(toolDir)
        savedExecutable = AcadusSettings.getInstance().state.acadusKbExecutablePath
        AcadusSettings.getInstance().state.acadusKbExecutablePath = fake.executable.path
        base = File(project.basePath!!)
        // The light project is reused across methods, so reset what earlier tests changed.
        AcadusProjectSettings.getInstance(project).state.apply {
            knowledgeBaseExternalPath = ""
            knowledgeBaseAgentsConnectedPath = ""
            knowledgeBaseAgentsConnectedVersion = ""
        }
        File(base, "literature").deleteRecursively()
        File(base, "CLAUDE.md").delete()
        File(base, ".claude").deleteRecursively()
    }

    override fun tearDown() {
        try {
            AcadusSettings.getInstance().state.acadusKbExecutablePath = savedExecutable
            toolDir.deleteRecursively()
        } finally {
            super.tearDown()
        }
    }

    private val service get() = KnowledgeBaseService.getInstance(project)

    fun testTheDefaultKnowledgeBaseIsLiteratureAndOffUntilCreated() {
        assertEquals(File(base, "literature").canonicalPath, service.root().canonicalPath)
        assertFalse(service.isPresent())
        assertEquals("literature/", service.displayPath())
    }

    fun testAnExternalKnowledgeBaseWinsAndIsReportedAsExternal() {
        val external = Files.createTempDirectory("acadus-kb-external").toFile()
        try {
            File(external, "acadus-kb.toml").writeText("[kb]\nname = \"Thesis\"\n")
            service.link(external)

            val status = service.status()
            assertTrue(status.present)
            assertTrue(status.external)
            assertEquals("Thesis", status.name)
            assertEquals(external.canonicalPath, status.root.canonicalPath)
        } finally {
            external.deleteRecursively()
        }
    }

    fun testLinkRefusesAFolderThatIsNotAKnowledgeBase() {
        val folder = Files.createTempDirectory("not-a-kb").toFile()
        try {
            assertThrows(KnowledgeBaseException::class.java) { service.link(folder) }
        } finally {
            folder.deleteRecursively()
        }
    }

    fun testCreateInitializesTheConfiguredFolderNamedAfterTheProject() {
        val root = service.create(null)

        assertTrue(File(root, "acadus-kb.toml").isFile)
        assertEquals(project.name, service.status().name)
        val init = fake.calls().single { "\"init\"" in it }
        assertTrue(init, File(base, "literature").path in init)
        assertThrows(KnowledgeBaseException::class.java) { service.create(null) }
    }

    fun testConnectAgentsInstallsTheSkillLocallyAndPointsClaudeMdAtIt() {
        service.create(null)

        service.connectAgents(null)

        val install = fake.calls().single { "\"agent\"" in it }
        assertTrue(install, "\"--scope\", \"local\"" in install && "\"--kb\"" in install)
        assertTrue(File(base, ".claude/skills/acadus-kb/SKILL.md").isFile)
        val claudeMd = File(base, "CLAUDE.md").readText()
        assertTrue(claudeMd.contains(KnowledgeBaseService.CLAUDE_MD_HEADING))
        assertTrue(claudeMd.contains("in `literature/`"))
        assertTrue(service.status().agentsConnected)

        // Connecting again does not duplicate the section.
        service.connectAgents(null)
        assertEquals(1, Regex(KnowledgeBaseService.CLAUDE_MD_HEADING).findAll(File(base, "CLAUDE.md").readText()).count())
    }

    fun testAMovedProjectNeedsItsAgentsReconnected() {
        service.create(null)
        AcadusProjectSettings.getInstance(project).state.knowledgeBaseAgentsConnectedPath = "/somewhere/else"

        val status = service.status()

        assertFalse(status.agentsConnected)
        assertTrue(status.agentsNeedReconnect)
    }

    fun testPlansComeFromAcadusKb() {
        service.create(null)

        val plan = service.planSync(null)

        assertEquals(2, plan.papers)
        assertEquals(3, plan.cards)
        assertEquals(0.75, plan.estimatedCostUsd)
    }

    fun testCommandsNeedAKnowledgeBase() {
        assertThrows(KnowledgeBaseException::class.java) { service.planSync(null) }
    }

    fun testAnOldAcadusKbIsReportedWithTheUpgradeCommand() {
        val old = FakeAcadusKb(Files.createTempDirectory("acadus-kb-old").toFile(), version = "1.0.0")
        AcadusSettings.getInstance().state.acadusKbExecutablePath = old.executable.path

        val problem = service.tool().problem()

        assertNotNull(problem)
        assertTrue(problem!!, problem.contains("1.1.0"))
        old.executable.parentFile.deleteRecursively()
    }

    fun testConfigPathIsReplacedOrAppended() {
        assertEquals("acadus.knowledge-base.path = \"refs/kb\"\n", KnowledgeBaseService.withKnowledgeBasePath("", "refs/kb"))
        assertEquals(
            "acadus.ai.provider = \"none\"\nacadus.knowledge-base.path = \"kb\"\n",
            KnowledgeBaseService.withKnowledgeBasePath("acadus.ai.provider = \"none\"", "kb")
        )
        assertEquals(
            "a = 1\nacadus.knowledge-base.path = \"new\"\nb = 2\n",
            KnowledgeBaseService.withKnowledgeBasePath("a = 1\nacadus.knowledge-base.path = \"old\"\nb = 2\n", "new")
        )
    }

    fun testKnowledgeBaseNameIsReadFromTheKbTable() {
        val root = Files.createTempDirectory("kb-name").toFile()
        try {
            File(root, "acadus-kb.toml").writeText("[provider]\nname = \"not this\"\n\n[kb]\nname = \"Code translation\"  # shown in the UI\n")
            assertEquals("Code translation", KnowledgeBaseService.kbName(root))
        } finally {
            root.deleteRecursively()
        }
    }
}
