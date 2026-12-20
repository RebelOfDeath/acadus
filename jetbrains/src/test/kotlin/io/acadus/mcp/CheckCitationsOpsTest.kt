package io.acadus.mcp

import com.intellij.openapi.progress.EmptyProgressIndicator
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import io.acadus.adapters.kb.AcadusKbCli
import io.acadus.adapters.kb.FakeCiteKb
import io.acadus.settings.AcadusProjectSettings
import io.acadus.settings.AcadusSettings
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.nio.file.Files

class CheckCitationsOpsTest : BasePlatformTestCase() {

    private lateinit var toolDir: File
    private lateinit var fake: FakeCiteKb
    private lateinit var base: File
    private var savedExecutable = ""

    override fun setUp() {
        super.setUp()
        toolDir = Files.createTempDirectory("acadus-cite-mcp").toFile()
        fake = FakeCiteKb(toolDir)
        savedExecutable = AcadusSettings.getInstance().state.acadusKbExecutablePath
        AcadusSettings.getInstance().state.acadusKbExecutablePath = fake.executable.path
        base = File(project.basePath!!).also { it.mkdirs() }
        AcadusProjectSettings.getInstance(project).state.apply {
            knowledgeBaseExternalPath = ""
            knowledgeBaseConnection = "folder"
        }
        File(base, "literature").deleteRecursively()
        File(base, "refs.bib").writeText("@article{smith2020study,\n  title={A study}\n}\n")
    }

    override fun tearDown() {
        try {
            AcadusSettings.getInstance().state.acadusKbExecutablePath = savedExecutable
            toolDir.deleteRecursively()
            File(base, "refs.bib").delete()
        } finally {
            super.tearDown()
        }
    }

    private fun check(bibPath: String? = "refs.bib", offline: Boolean = false, only: List<String> = emptyList()) =
        ReferencesOps(project).checkCitations(bibPath, offline, only, EmptyProgressIndicator())

    fun testTheResultIsAcadusKbsReport() {
        fake.mode("issues")

        val result = check()

        assertEquals("issues", result.status)
        assertEquals(File(base, "refs.bib").canonicalPath, File(result.file!!).canonicalPath)
        val summary = result.summary.jsonObject
        assertEquals("3", summary["total"]!!.jsonPrimitive.content)
        assertEquals("1", summary["mismatch"]!!.jsonPrimitive.content)
        val entries = result.entries as JsonArray
        assertEquals(listOf("verified", "mismatch", "not_found"), entries.map { it.jsonObject["status"]!!.jsonPrimitive.content })
        val encoded = Json.encodeToString(CitationCheckResult.serializer(), result)
        assertTrue(encoded, encoded.contains("\"knowledge_base\":null") || !encoded.contains("knowledgeBase"))
    }

    fun testOptionsAreForwardedAndABibPathOutsideTheProjectIsRefused() {
        check(offline = true, only = listOf("smith2020study"))

        val call = fake.checks().single()
        assertTrue(call, call.contains("\"--offline\"") && call.contains("\"--only\", \"smith2020study\""))
        assertThrows(AcadusToolException::class.java) { check(bibPath = "../outside.bib") }
    }

    fun testAMissingAcadusKbIsAToolErrorWithTheInstallCommand() {
        AcadusSettings.getInstance().state.acadusKbExecutablePath = File(toolDir, "missing").path

        val error = thrown<AcadusToolException> { check() }

        assertTrue(error.message, error.message!!.contains(AcadusKbCli.INSTALL_COMMAND))
    }

    fun testAUsageErrorIsAToolError() {
        fake.mode("usage")

        val error = thrown<AcadusToolException> { check() }

        assertTrue(error.message, error.message!!.contains("no such file"))
    }
    private inline fun <reified T : Throwable> thrown(block: () -> Any?): T {
        try {
            block()
        } catch (e: Throwable) {
            if (e is T) return e
            throw e
        }
        throw AssertionError("expected ${T::class.java.simpleName}")
    }
}
