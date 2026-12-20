package com.jetbrains.acadus

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.settings.AcadusConfig
import java.io.File
import java.nio.file.Files

/**
 * reference.conf always supplies a value, so "fall back to Settings when the config is blank"
 * never fired and rewrites went to the bundled default endpoint even with a local one set in
 * Settings. These pin the intended order: explicit conf file, then Settings, then reference.conf.
 */
class AcadusConfigLayeringTest : BasePlatformTestCase() {

    private lateinit var fakeHome: File
    private var realHome: String? = null

    override fun setUp() {
        super.setUp()
        // Points the user-level ~/.acadus/acadus.conf lookup at an empty temp dir, so a real
        // file on the machine running the suite can't change the outcome.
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

    fun testSettingsEndpointWinsOverBundledDefault() {
        val config = AcadusConfig(project)

        assertEquals("http://localhost:11434/v1", config.resolveHttpBaseUrl("http://localhost:11434/v1"))
        assertEquals("llama3", config.resolveHttpModel("llama3"))
        assertEquals("/opt/bin/claude", config.resolveClaudeCliPath("/opt/bin/claude"))
    }

    fun testNoBundledEndpointWhenNothingIsConfigured() {
        val config = AcadusConfig(project)

        assertEquals("", config.resolveHttpBaseUrl(""))
        assertEquals("openai/gpt-4o-mini", config.resolveHttpModel(""))
        assertEquals("claude", config.resolveClaudeCliPath(""))
    }

    fun testExplicitConfFileWinsOverSettings() {
        File(fakeHome, ".acadus/acadus.conf").apply {
            parentFile.mkdirs()
            writeText(
                """
                acadus.ai.http.base-url = "https://api.openai.com/v1"
                acadus.ai.claude-cli.executable-path = "/usr/local/bin/claude"
                """.trimIndent()
            )
        }
        val config = AcadusConfig(project)

        assertEquals("https://api.openai.com/v1", config.resolveHttpBaseUrl("http://localhost:11434/v1"))
        assertEquals("/usr/local/bin/claude", config.resolveClaudeCliPath("/opt/bin/claude"))
        // Not set in the file, so Settings still applies.
        assertEquals("llama3", config.resolveHttpModel("llama3"))
    }
}
