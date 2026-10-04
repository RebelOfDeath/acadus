package com.jetbrains.acadus.adapters.kb

import com.intellij.execution.process.ProcessOutput
import junit.framework.TestCase
import java.io.File
import java.nio.file.Files

class AcadusKbCliTest : TestCase() {

    fun testEveryCommandNamesItsKnowledgeBaseAndAsksForJson() {
        val cmd = AcadusKbCli.command("/opt/acadus-kb", File("/work/literature"), listOf("sync", "--plan"))

        // --kb must be explicit: acadus-kb only walks up from its cwd, never down into literature/.
        assertEquals(listOf("/opt/acadus-kb", "--kb", "/work/literature", "-q", "sync", "--plan"), cmd.getCommandLineList(null))
    }

    fun testTheFinalJsonLineIsTheResult() {
        val output = ProcessOutput("progress\n{\"status\": \"success\", \"plan\": {\"intake\": 2}}\n", "", 0, false, false)

        val res = AcadusKbCli.parse(output)

        assertTrue(res.ok)
        assertEquals("success", res.status)
    }

    fun testFailuresReportAcadusKbsReason() {
        val output = ProcessOutput("{\"status\": \"failure\", \"reason\": \"another acadus-kb writer holds the lock\"}\n", "", 1, false, false)

        val res = AcadusKbCli.parse(output)

        assertFalse(res.ok)
        assertEquals("another acadus-kb writer holds the lock", res.failureMessage())
    }

    fun testOutputWithoutJsonFallsBackToStderr() {
        val res = AcadusKbCli.parse(ProcessOutput("", "Traceback\nModuleNotFoundError: mcp\n", 1, false, false))

        assertNull(res.json)
        assertEquals("ModuleNotFoundError: mcp", res.failureMessage())
    }

    fun testVersionComparison() {
        assertTrue(AcadusKbCli.isAtLeast("1.1.0", "1.1.0"))
        assertTrue(AcadusKbCli.isAtLeast("1.10.0", "1.9.2"))
        assertTrue(AcadusKbCli.isAtLeast("2.0", "1.1.0"))
        assertFalse(AcadusKbCli.isAtLeast("1.0.0", "1.1.0"))
        assertFalse(AcadusKbCli.isAtLeast("1.1.0rc1", "1.2"))
    }

    fun testVersionComesFromTheExecutable() {
        val dir = Files.createTempDirectory("acadus-kb-cli").toFile()
        try {
            val fake = FakeAcadusKb(dir, version = "1.2.3")
            assertEquals("1.2.3", AcadusKbCli.version(fake.executable.path))
            assertEquals(fake.executable.path, AcadusKbCli.resolveExecutable(fake.executable.path))
            assertNull(AcadusKbCli.resolveExecutable(File(dir, "missing").path))
        } finally {
            dir.deleteRecursively()
        }
    }
}
