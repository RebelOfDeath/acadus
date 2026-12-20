package com.jetbrains.acadus.engine

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.adapters.ExecutionService
import com.jetbrains.acadus.adapters.GitHead
import com.jetbrains.acadus.engine.runformat.CanonicalJson
import com.jetbrains.acadus.engine.runformat.DiskTree
import com.jetbrains.acadus.engine.runformat.InputsHash
import com.jetbrains.acadus.engine.runformat.OutputHash
import com.jetbrains.acadus.model.ArtifactDecl
import com.jetbrains.acadus.model.ArtifactKind
import com.jetbrains.acadus.model.EnvironmentIdentity
import com.jetbrains.acadus.model.Producer
import com.jetbrains.acadus.model.RunRecords
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import java.io.File
import java.nio.file.Files
import java.util.Base64
import java.util.Locale

/**
 * Runs acadus-exp's shared fixtures (`src/test/testData/run-format/`, see its README for the case
 * formats and the commit they were copied from) against the plugin's Kotlin code: fingerprints,
 * values, canonical JSON, the git rules of the dirty flag and patch hash, record reading, and
 * the `acadus-run/2` export with its refusals. The default locale is German for the whole class,
 * since the format rules say `Locale.ROOT` and a `,` decimal separator would show a violation.
 *
 * Cases the plugin does not support are listed in [UNSUPPORTED] with the reason; the test fails
 * for a listed case that starts to pass, so the list cannot go stale.
 */
class RunFormatFixturesTest : BasePlatformTestCase() {

    private val root = File("src/test/testData/run-format")
    private val json = Json { ignoreUnknownKeys = true }
    private var savedLocale: Locale = Locale.getDefault()
    private val tempDirs = mutableListOf<File>()

    override fun setUp() {
        super.setUp()
        savedLocale = Locale.getDefault()
        Locale.setDefault(Locale.GERMAN)
    }

    override fun tearDown() {
        try {
            Locale.setDefault(savedLocale)
            tempDirs.forEach { it.deleteRecursively() }
        } finally {
            super.tearDown()
        }
    }

    private fun cases(folder: String): List<Pair<String, JsonObject>> =
        File(root, folder).listFiles { f -> f.extension == "json" }!!.sortedBy { it.name }
            .map { it.nameWithoutExtension to json.parseToJsonElement(it.readText()).jsonObject }

    private fun tempDir(): File = Files.createTempDirectory("acadus-fixture").toFile().also { tempDirs += it }

    /** Drops keys whose value is null, at every depth: a reader treats a JSON null like an absent key. */
    private fun withoutNulls(e: JsonElement): JsonElement = when (e) {
        is JsonObject -> JsonObject(e.filterValues { it !is JsonNull }.mapValues { withoutNulls(it.value) })
        is JsonArray -> JsonArray(e.map { withoutNulls(it) })
        else -> e
    }

    private fun str(e: JsonElement?): String? = (e as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull

    private fun strings(e: JsonElement?): List<String> = (e as? JsonArray)?.map { it.jsonPrimitive.content }.orEmpty()

    private fun writeFiles(dir: File, files: JsonObject) {
        for ((rel, spec) in files) {
            val file = File(dir, rel).also { it.parentFile.mkdirs() }
            val o = spec.jsonObject
            o["text"]?.let { file.writeBytes(it.jsonPrimitive.content.toByteArray(Charsets.UTF_8)) }
            o["base64"]?.let { file.writeBytes(Base64.getDecoder().decode(it.jsonPrimitive.content)) }
        }
    }

    private fun producerOf(o: JsonObject) = Producer(
        id = o.getValue("id").jsonPrimitive.content,
        script = o.getValue("script").jsonPrimitive.content,
        inputs = strings(o["inputs"]),
        artifacts = o["artifacts"]?.jsonArray.orEmpty().map { artifactOf(it.jsonObject) },
        args = strings(o["args"]),
        env = o["env"]?.jsonObject?.mapValues { it.value.jsonPrimitive.content }.orEmpty()
    )

    private fun artifactOf(o: JsonObject) = ArtifactDecl(
        id = o.getValue("id").jsonPrimitive.content,
        kind = if (o.getValue("kind").jsonPrimitive.content == "figure") ArtifactKind.FIGURE else ArtifactKind.VALUE,
        path = o.getValue("path").jsonPrimitive.content,
        selector = str(o["selector"]),
        format = str(o["format"])
    )

    // --- fingerprint/*.json ---------------------------------------------------------------------

    fun testFingerprintCases() {
        val all = cases("fingerprint")
        assertTrue(all.isNotEmpty())
        for ((name, case) in all) {
            val dir = tempDir()
            writeFiles(dir, case.getValue("files").jsonObject)
            strings(case["dirs"]).forEach { File(dir, it).mkdirs() }
            case["mtimes_ms"]?.jsonObject?.forEach { (rel, ms) -> assertTrue(File(dir, rel).setLastModified(ms.jsonPrimitive.long())) }

            val producer = producerOf(case.getValue("producer").jsonObject)
            val expect = case.getValue("expect").jsonObject
            val tree = DiskTree(dir)

            assertEquals("$name: input paths", strings(expect["input_paths"]), InputsHash.inputPaths(tree, producer))

            val identity = case.getValue("environment_identity").jsonObject.let {
                EnvironmentIdentity(it.getValue("kind").jsonPrimitive.content, it.getValue("identity").jsonPrimitive.content)
            }
            val params = case["params"]?.jsonObject
            val seed = case["seed"]?.jsonPrimitive?.longOrNull
            assertEquals("$name: inputs hash", str(expect["inputs_hash"]), InputsHash.v2(tree, producer, identity, params, seed))
            assertEquals("$name: version 1 inputs hash", str(expect["inputs_hash_v1"]), InputsHash.v1(tree, producer, str(case["legacy_env_signature"])!!))
            expect["params_canonical"]?.let { assertEquals("$name: canonical params", it.jsonPrimitive.content, CanonicalJson.encode(params!!)) }

            fun outputOf(a: ArtifactDecl): String? = OutputHash.of(a, File(dir, a.path).takeIf { it.isFile }?.readBytes())
            val hashes = expect.getValue("outputs_hash").jsonObject
            for (a in producer.artifacts) assertEquals("$name: output hash of ${a.id}", str(hashes[a.id]), outputOf(a))
            assertEquals("$name: every artifact has an expected hash", producer.artifacts.map { it.id }.toSet(), hashes.keys)

            val formatted = expect.getValue("formatted_values").jsonObject
            for ((id, value) in formatted) {
                val a = producer.artifacts.first { it.id == id }
                val bytes = File(dir, a.path).takeIf { it.isFile }?.readBytes()
                assertEquals("$name: formatted value of $id", str(value), bytes?.let { OutputHash.formattedValue(a, it) })
            }

            expect["written"]?.let { written ->
                val started = case.getValue("run_started_ms").jsonPrimitive.long()
                val wrote = ExecutionService.artifactsWrittenSince(dir, producer.artifacts, started)
                assertEquals("$name: written since the start", strings(written), wrote.map { it.id })
                val expected = expect.getValue("outputs_hash_written").jsonObject
                assertEquals("$name: hashes of what was written", expected.mapValues { it.value.jsonPrimitive.content },
                    wrote.mapNotNull { a -> outputOf(a)?.let { a.id to it } }.toMap())
            }
        }
    }

    private fun JsonElement.long(): Long = jsonPrimitive.longOrNull ?: error("not a long: $this")

    private fun JsonPrimitive.long(): Long = longOrNull ?: error("not a long: $this")

    // --- values.json and canonical-json.json ----------------------------------------------------

    fun testValueCases() {
        val file = json.parseToJsonElement(File(root, "values.json").readText()).jsonObject
        val all = file.getValue("cases").jsonArray.map { it.jsonObject }
        assertTrue(all.size > 50)
        for (c in all) {
            val name = c.getValue("name").jsonPrimitive.content
            val selector = c.getValue("selector").jsonPrimitive.content
            val format = str(c["format"])
            val extracted = OutputHash.extract(c.getValue("content").jsonPrimitive.content, selector)
            assertEquals("$name: extracted", str(c["extracted"]), extracted)
            val expected = str(c["expected"])
            if (c["unsupported"]?.jsonPrimitive?.contentOrNull == "true") {
                // Outside the fixed set: the hashed form refuses it. The shown form keeps working for any Java conversion.
                assertNull("$name: an unsupported case has no expected value", expected)
                try {
                    JsonSelector.formatValueStrict(extracted!!, format)
                    fail("$name: format '$format' must be refused")
                } catch (_: UnsupportedFormatException) {
                }
                continue
            }
            if (extracted == null) {
                assertNull(name, expected)
                continue
            }
            assertEquals("$name: formatted (hashed form)", expected, JsonSelector.formatValueStrict(extracted, format))
            assertEquals("$name: formatted (shown form)", expected, JsonSelector.formatValue(extracted, format))
        }
    }

    fun testCanonicalJsonCases() {
        val file = json.parseToJsonElement(File(root, "canonical-json.json").readText()).jsonObject
        val all = file.getValue("cases").jsonArray.map { it.jsonObject }
        assertTrue(all.isNotEmpty())
        for (c in all) {
            val value = c.getValue("value").jsonPrimitive.content
            assertEquals(value, c.getValue("canonical").jsonPrimitive.content, CanonicalJson.encode(json.parseToJsonElement(value)))
        }
    }

    fun testFormattingIgnoresTheDefaultLocale() {
        // The German default is in force: `String.format` without a locale would write a comma.
        assertEquals("2,5", String.format("%.1f", 2.5))
        assertEquals("2.5", JsonSelector.formatValue("2.5", ".1f"))
        assertEquals("1,234.50", JsonSelector.formatValue("1234.5", "%,.2f"))
        // 0.8765 * 100 is 87.64999999999999 as a double.
        assertEquals("87.6%", JsonSelector.formatValue("0.8765", ".1%"))
        assertEquals("87.7%", JsonSelector.formatValue("87.654", "%.1f%%"))
        assertEquals("3.14", JsonSelector.formatValueStrict("3.14159", "%.2f"))
    }

    fun testFormatsOutsideTheFixedSetAreRefusedWhenHashedAndStillShown() {
        for (format in listOf("%e", "%.3g", "%s", "%b", "%a", "%n", "%#.2f", "%#x", "%1\$.2f", "%<f", "%tY", "%TH", "x %.1f %S")) {
            try {
                JsonSelector.formatValueStrict("2.5", format)
                fail("expected '$format' to be refused")
            } catch (_: UnsupportedFormatException) {
            }
        }
        // Shown values keep working for any Java conversion, in the root locale.
        assertEquals("2.500000e+00", JsonSelector.formatValue("2.5", "%e"))
        // And an output hash is not made for one.
        val artifact = ArtifactDecl("v", ArtifactKind.VALUE, "m.json", "$.x", "%e")
        assertNull(OutputHash.of(artifact, """{"x": 2.5}""".toByteArray()))
        assertNotNull(OutputHash.of(artifact.copy(format = "%.2f"), """{"x": 2.5}""".toByteArray()))
        // Text that is not a number is never formatted, so the conversion does not matter.
        assertEquals("n/a", JsonSelector.formatValueStrict("n/a", "%e"))
    }

    // --- git/*.json -----------------------------------------------------------------------------

    fun testGitCases() {
        val all = cases("git")
        assertTrue(all.isNotEmpty())
        for ((name, case) in all) {
            val dir = tempDir().canonicalFile
            val git = case.getValue("git").jsonObject
            writeFiles(dir, case.getValue("files").jsonObject)
            str(git["gitignore"])?.let { File(dir, ".gitignore").writeText(it) }
            if (git.getValue("init").jsonPrimitive.content == "true") {
                runGit(dir, "init", "-q", "-b", "main")
                val commit = strings(git["commit"])
                if (commit.isNotEmpty()) {
                    runGit(dir, "add", "--", *(commit + listOfNotNull(".gitignore".takeIf { git["gitignore"] != null })).toTypedArray())
                    runGit(dir, "commit", "-q", "-m", "init")
                }
            }
            writeFiles(dir, git["then_files"]?.jsonObject ?: JsonObject(emptyMap()))
            val stage = strings(git["stage"])
            if (stage.isNotEmpty()) runGit(dir, "add", "--", *stage.toTypedArray())

            val state = GitHead.inspect(File(dir, case.getValue("script").jsonPrimitive.content), strings(case["own_files"]), dir)
            val expect = case.getValue("expect").jsonObject
            assertEquals("$name: in git", expect.getValue("in_git").jsonPrimitive.content.toBoolean(), state.inGit)
            assertEquals("$name: has a commit", expect.getValue("has_commit").jsonPrimitive.content.toBoolean(), state.commit != null)
            assertEquals("$name: dirty", expect.getValue("dirty").jsonPrimitive.content.toBoolean(), state.dirty)
            assertEquals("$name: patch hash", str(expect["patch_hash"]), state.patchHash)
        }
    }

    private fun runGit(dir: File, vararg args: String) {
        val builder = ProcessBuilder(listOf("git") + args).directory(dir).redirectErrorStream(true)
        builder.environment().apply {
            put("GIT_AUTHOR_NAME", "a"); put("GIT_AUTHOR_EMAIL", "a@x")
            put("GIT_COMMITTER_NAME", "a"); put("GIT_COMMITTER_EMAIL", "a@x")
            put("GIT_CONFIG_GLOBAL", "/dev/null"); put("GIT_CONFIG_SYSTEM", "/dev/null")
        }
        val process = builder.start()
        val out = process.inputStream.bufferedReader().readText()
        assertEquals("git ${args.toList()}: $out", 0, process.waitFor())
    }

    // --- records/*.json -------------------------------------------------------------------------

    fun testRecordCases() {
        val all = cases("records")
        assertTrue(all.isNotEmpty())
        for ((name, case) in all) {
            val text = case.getValue("input").toString()
            val record = RunRecords.parse(text, str(case["file_id"]))
            val expect = case.getValue("expect").jsonObject
            assertEquals("$name: read version", expect.getValue("read_version").jsonPrimitive.intOrNull, RunRecords.readVersion(text))
            val written = json.parseToJsonElement(RunRecords.encode(record)).jsonObject
            assertEquals("$name: loaded and written back", withoutNulls(expect.getValue("loaded")), withoutNulls(written))
        }
    }

    // --- exports/*.json -------------------------------------------------------------------------

    fun testExportCases() {
        val all = cases("exports")
        assertTrue(all.isNotEmpty())
        for ((name, case) in all) {
            val fileId = str(case["file_id"])
            var recordJson = case.getValue("record").jsonObject
            case["pad_params_bytes"]?.let { n ->
                recordJson = JsonObject(recordJson + ("params" to JsonObject(mapOf("pad" to JsonPrimitive("x".repeat(n.jsonPrimitive.intOrNull!!))))))
            }
            val expect = case.getValue("expect").jsonObject
            val project = case.getValue("project").jsonPrimitive.content
            try {
                // A record whose id or version is broken is refused when read, which the reference does not do for these cases.
                val record = RunRecords.parse(recordJson.toString(), fileId)
                val export = RunExportService.build(project, record, fileId ?: "", record.tests, ExportVersion.V2)
                val text = RunExportService.encodeWithinLimit(export)
                val expected = expect["export"] ?: fail("$name: expected refusal '${str(expect["refused"])}' but got an export")
                assertEquals("$name: export", withoutNulls(expected), withoutNulls(json.parseToJsonElement(text)))
                assertTrue("$name: ends with a newline", text.endsWith("}\n"))
                assertTrue("$name: four-space indent", text.contains("\n    \"project\""))
            } catch (e: RunExportException) {
                assertEquals("$name: refusal code (${e.message})", str(expect["refused"]), e.code)
            }
        }
    }

    private fun fail(message: String): Nothing = throw AssertionError(message)

    companion object {
        /** Fixture cases the plugin does not support: `<folder>/<name>` to the reason. */
        val UNSUPPORTED: Map<String, String> = emptyMap()
    }
}
