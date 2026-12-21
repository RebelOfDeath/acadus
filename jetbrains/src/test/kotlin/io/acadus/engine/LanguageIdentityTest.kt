package io.acadus.engine

import com.intellij.openapi.application.WriteAction
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import io.acadus.model.Producer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.nio.file.Files

/**
 * Runs acadus-exp's identity cases (`src/test/testData/identity/cases.json`, see its README) against the plugin's
 * Kotlin code with fake version commands: every case must reach the identity string acadus-exp recorded.
 */
class LanguageIdentityTest : BasePlatformTestCase() {

    private val cases: List<JsonObject> =
        Json.parseToJsonElement(File("src/test/testData/identity/cases.json").readText()).jsonObject["cases"]!!.jsonArray.map { it.jsonObject }

    private class Call(val argv: List<String>, val cwd: File?, val timeoutMs: Long)

    private val calls = mutableListOf<Call>()
    private val tempDirs = mutableListOf<File>()

    override fun setUp() {
        super.setUp()
        LanguageIdentity.clearProbes()
    }

    override fun tearDown() {
        try {
            LanguageIdentity.runner = LanguageIdentity.ProcessRunner
            LanguageIdentity.clearProbes()
            tempDirs.forEach { it.deleteRecursively() }
        } finally {
            super.tearDown()
        }
    }

    private fun str(case: JsonObject, key: String) = case[key]!!.jsonPrimitive.content

    /** Answers the probes of [case] and nothing else; a command that is not listed does not start. */
    private fun fakeRunner(case: JsonObject) {
        val probes = case["probes"]!!.jsonArray.map { it.jsonObject }.associateBy { p -> p["argv"]!!.jsonArray.map { it.jsonPrimitive.content } }
        LanguageIdentity.runner = LanguageIdentity.Runner { argv, cwd, timeoutMs ->
            calls += Call(argv, cwd, timeoutMs)
            val probe = probes[argv] ?: return@Runner null
            val flag = { key: String -> probe[key]?.jsonPrimitive?.boolean == true }
            if (flag("start_error") || flag("timed_out") || probe["exit_code"]!!.jsonPrimitive.int != 0) null
            else LanguageIdentity.Output(probe["stdout"]!!.jsonPrimitive.content, probe["stderr"]!!.jsonPrimitive.content)
        }
    }

    private fun producerOf(case: JsonObject): Producer {
        val kind = str(case, "kind")
        val fields = linkedMapOf<String, kotlinx.serialization.json.JsonElement>("kind" to JsonPrimitive(kind))
        if (kind == "command") fields["argv"] = JsonArray(listOf(JsonPrimitive("./build-and-run.sh")))
        else fields["script"] = JsonPrimitive("analysis/run.x")
        fields.putAll(case["run"]!!.jsonObject)
        return Producer(id = "p", script = if (kind == "command") "" else "analysis/run.x", artifacts = emptyList(), run = JsonObject(fields))
    }

    /** An executable that prints what `python --version` prints, one folder per call so the per-path cache does not mix cases. */
    private fun fakePython(version: String): String {
        val dir = Files.createTempDirectory("acadus-identity-python").toFile().also { tempDirs += it }
        val script = File(dir, "python3")
        script.writeText("#!/bin/sh\necho 'Python $version'\n")
        script.setExecutable(true)
        return script.path
    }

    private fun isWindows() = System.getProperty("os.name").lowercase().startsWith("windows")

    fun testEveryCaseReachesTheIdentityOfAcadusExp() {
        assertTrue(cases.size > 20)
        if (isWindows()) return // the fake Python is a shell script
        val written = mutableListOf<String>()
        for (case in cases) {
            val name = str(case, "name")
            for (path in written) myFixture.findFileInTempDir(path)?.let { file -> WriteAction.run<Exception> { file.delete(this) } }
            written.clear()
            for ((path, spec) in case["files"]!!.jsonObject) {
                myFixture.addFileToProject(path, spec.jsonObject["text"]!!.jsonPrimitive.content)
                written += path
            }
            LanguageIdentity.clearProbes()
            calls.clear()
            fakeRunner(case)
            val python = case["python_version"]?.takeIf { it !is kotlinx.serialization.json.JsonNull }?.jsonPrimitive?.content?.let(::fakePython)
            val identity = FingerprintService(project).environmentIdentityFor(producerOf(case), python)
            val expect = case["expect"]!!.jsonObject
            assertEquals(name, "bare", identity.kind)
            assertEquals(name, expect["identity"]!!.jsonPrimitive.content, identity.identity)
            assertEquals("$name: details", expect["problem"]!!.jsonPrimitive.boolean, identity.details != null)
        }
    }

    private fun caseNamed(name: String) = cases.first { str(it, "name") == name }

    fun testEachCommandRunsOnceAndInTheProducerWorkingDirectory() {
        val case = caseNamed("command-toolchain-rust")
        fakeRunner(case)
        val producer = producerOf(case).copy(cwd = "analysis")
        val service = FingerprintService(project)
        service.environmentIdentityFor(producer, null)
        service.environmentIdentityFor(producer, null)
        FingerprintService(project).environmentIdentityFor(producer.copy(id = "other"), null)
        assertEquals(listOf(listOf("cargo", "--version"), listOf("rustc", "--version")), calls.map { it.argv })
        assertEquals(File(project.basePath!!, "analysis"), calls[0].cwd)
        assertEquals(LanguageIdentity.PROBE_TIMEOUT_MS, calls[0].timeoutMs)
    }

    fun testMatlabHasTheLongTimeoutAndStataIsNotProbed() {
        val matlab = caseNamed("matlab-last-line")
        fakeRunner(matlab)
        FingerprintService(project).environmentIdentityFor(producerOf(matlab), null)
        assertEquals(LanguageIdentity.SLOW_PROBE_TIMEOUT_MS, calls.single().timeoutMs)
        calls.clear()
        val stata = caseNamed("stata-declared-version")
        fakeRunner(stata)
        FingerprintService(project).environmentIdentityFor(producerOf(stata), null)
        assertTrue(calls.isEmpty())
    }

    fun testAPlainCommandAndAnEmptyToolchainKeepThePythonIdentity() {
        if (isWindows()) return
        val python = fakePython("3.12.4")
        val service = FingerprintService(project)
        fun command(extra: Map<String, kotlinx.serialization.json.JsonElement>) = Producer(
            id = "c", script = "", artifacts = emptyList(),
            run = JsonObject(mapOf("kind" to JsonPrimitive("command"), "argv" to JsonArray(listOf(JsonPrimitive("make")))) + extra)
        )
        assertEquals("python=3.12.4", service.environmentIdentityFor(command(emptyMap()), python).identity)
        assertEquals("python=3.12.4", service.environmentIdentityFor(command(mapOf("toolchain" to JsonArray(emptyList()))), python).identity)
        assertEquals("python=3.12.4", service.environmentIdentityFor(Producer(id = "p", script = "a.py", artifacts = emptyList()), python).identity)
    }

    fun testALanguageVersionOrLockFileChangesTheInputsHash() {
        val case = caseNamed("r-with-renv-lock")
        myFixture.addFileToProject("analysis/run.x", "x")
        fakeRunner(case)
        val producer = producerOf(case)
        val before = FingerprintService(project).inputsHash(producer)
        LanguageIdentity.clearProbes()
        LanguageIdentity.runner = LanguageIdentity.Runner { _, _, _ -> LanguageIdentity.Output("R scripting front-end version 4.5.0 (2025-04-11)\n", "") }
        assertFalse(before == FingerprintService(project).inputsHash(producer))
    }

    fun testThePythonTextRules() {
        assertEquals("a b c_d e", LanguageIdentity.identityValue("a\u00a0 b\t\u2003c;d\u001ce"))
        assertEquals("\ufeffx", LanguageIdentity.identityValue("\ufeffx"))
        assertEquals(listOf("a", "b", "c", "d"), LanguageIdentity.pythonLines("a\r\nb\u2028c\u0085d\n"))
        assertEquals(emptyList<String>(), LanguageIdentity.pythonLines(""))
        assertEquals("x", LanguageIdentity.toolchainLine("\n \u00a0\n", "x\n"))
        assertNull(LanguageIdentity.toolchainLine("", " \n"))
        assertEquals("lock=l;python=p;tool10=a;tool2=b", LanguageIdentity.identityString(mapOf("tool2" to "b", "python" to "p", "tool10" to "a", "lock" to "l")))
        val r = LanguageIdentity.languageFor("r")!!
        assertEquals("4.4.1", LanguageIdentity.parseVersion(r, "R scripting front-end version 4.4.1 (2024-06-14)\n"))
        assertNull(LanguageIdentity.parseVersion(r, "wrapperversion 1.2\n"))
        assertNull(LanguageIdentity.parseVersion(r, "version 4\n"))
        assertEquals("9.1.2-x", LanguageIdentity.parseVersion(r, "a version\n9.1.2-x y"))
        assertEquals("last", LanguageIdentity.parseVersion(LanguageIdentity.languageFor("matlab")!!, "\n first \n last \n\n"))
    }

    fun testTheProcessRunnerReadsBothStreamsAndStopsAtTheTimeLimit() {
        if (isWindows()) return
        val out = LanguageIdentity.ProcessRunner.run(listOf("/bin/sh", "-c", "echo out; echo err >&2"), null, 20_000)!!
        assertEquals("out", out.stdout.trim())
        assertEquals("err", out.stderr.trim())
        assertNull(LanguageIdentity.ProcessRunner.run(listOf("/bin/sh", "-c", "echo x; exit 3"), null, 20_000))
        assertNull(LanguageIdentity.ProcessRunner.run(listOf("/nonexistent/tool"), null, 20_000))
        val started = System.nanoTime()
        assertNull(LanguageIdentity.ProcessRunner.run(listOf("/bin/sh", "-c", "sleep 30"), null, 300))
        assertTrue("the limit did not stop the command", (System.nanoTime() - started) / 1_000_000 < 10_000)
    }
}
