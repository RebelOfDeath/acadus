package com.jetbrains.acadus.agents

import com.jetbrains.acadus.settings.AcadusConfig
import java.io.File
import java.nio.file.Files

/** A `.acadus/acadus.conf` file under `acadus.agents` beats the role table, which beats the old rewrite settings. */
class AgentRoleConfigFileTest : AgentTestCase() {

    private lateinit var fakeHome: File
    private var realHome: String? = null

    override fun setUp() {
        super.setUp()
        fakeHome = Files.createTempDirectory("acadus-home").toFile()
        realHome = System.getProperty("user.home")
        System.setProperty("user.home", fakeHome.absolutePath)
    }

    override fun tearDown() {
        try {
            realHome?.let { System.setProperty("user.home", it) }
            fakeHome.deleteRecursively()
        } finally {
            super.tearDown()
        }
    }

    private fun writeConf(text: String) {
        File(fakeHome, ".acadus/acadus.conf").apply {
            parentFile.mkdirs()
            writeText(text.trimIndent())
        }
    }

    fun testNothingIsOverriddenWithoutAFile() {
        val config = AcadusConfig(project)
        assertNull(config.agentRoleOverride("rewrite", "engine"))
        assertNull(config.agentDefaultEngineOverride())
    }

    fun testFileEngineAndModelWinOverTheRoleRow() {
        setRow(AgentRole.CITATION_CHECK, engine = "from-row", model = "row-model")
        writeConf(
            """
            acadus.agents.roles.citation-check.engine = "fake"
            acadus.agents.roles.citation-check.model = "file-model"
            """
        )
        val resolved = agents.resolve(AgentRole.CITATION_CHECK)
        assertEquals("fake", resolved.engineId)
        assertEquals("file-model", resolved.model)
    }

    fun testFileDefaultEngineWinsOverTheSettingsDefault() {
        writeConf("""acadus.agents.default-engine = "from-file"""")
        assertEquals("from-file", agents.resolve(AgentRole.PLAN).engineId)
    }

    fun testBlankFileValueIsIgnored() {
        writeConf("""acadus.agents.roles.plan.engine = "  """")
        assertEquals("fake", agents.resolve(AgentRole.PLAN).engineId)
    }
}
