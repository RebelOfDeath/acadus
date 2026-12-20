package com.jetbrains.acadus.trajectory

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.adapters.kb.FakeAcadusKb
import com.jetbrains.acadus.settings.AcadusProjectSettings
import com.jetbrains.acadus.settings.AcadusSettings
import java.io.File
import java.nio.file.Files

/** A project folder with the project side of the fixture on disk, a knowledge base folder, and a [FakeAcadusKb] as the CLI. */
abstract class TrajectoryTestCase : BasePlatformTestCase() {

    protected lateinit var base: File
    protected lateinit var toolDir: File
    protected lateinit var kbTool: FakeAcadusKb
    private var savedExecutable = ""

    protected open val kbSessionSeed = false

    override fun setUp() {
        super.setUp()
        base = File(project.basePath!!)
        toolDir = Files.createTempDirectory("acadus-trajectory-kb").toFile()
        savedExecutable = AcadusSettings.getInstance().state.acadusKbExecutablePath
        AcadusProjectSettings.getInstance(project).state.apply {
            knowledgeBaseExternalPath = ""
            knowledgeBaseAgentsConnectedPath = ""
            knowledgeBaseConnection = "folder"
            knowledgeBaseCommand = ""
            knowledgeBaseServerUrl = ""
        }
        clean()
        File(base, ".acadus").mkdirs()
        File(base, "literature").mkdirs()
        File(base, "literature/acadus-kb.toml").writeText("[kb]\nname = \"t\"\n")
        kbTool = FakeAcadusKb(toolDir, "2.0.0", sessionSeed = kbSessionSeed)
        AcadusSettings.getInstance().state.acadusKbExecutablePath = kbTool.executable.path
    }

    override fun tearDown() {
        try {
            AcadusSettings.getInstance().state.acadusKbExecutablePath = savedExecutable
            toolDir.deleteRecursively()
            clean()
        } finally {
            super.tearDown()
        }
    }

    private fun clean() {
        File(base, ".acadus").deleteRecursively()
        File(base, "literature").deleteRecursively()
    }

    protected fun withProjectSide() = TrajectoryFixtures.writeProject(base)
}
