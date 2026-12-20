package com.jetbrains.acadus.engine

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.model.ArtifactDecl
import com.jetbrains.acadus.model.ArtifactKind
import com.jetbrains.acadus.model.EnvSignature
import com.jetbrains.acadus.model.ProducerTest
import com.jetbrains.acadus.model.RunRecord
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File

class RunExportServiceTest : BasePlatformTestCase() {

    private val baseDir get() = File(project.basePath!!)
    private val commit = "3f1c9a7b52e04d8a6c1f90b3e7d2a4c58b6e0f19"
    private val ideaId = "idea-trust-calibration-probe-k3x5q2"
    private val kbId = "kb-01jb3k9x4q8m2r7t5v6w0y1z2a"
    private val runId = "calibration-2026-10-19T09-14-22-481"

    private fun record(
        script: String? = "scripts/calibration.py",
        inputs: List<String> = listOf("data/sessions.csv"),
        artifacts: List<ArtifactDecl> = listOf(
            ArtifactDecl("calibration_error", ArtifactKind.VALUE, "out/calibration.json", "$.error", ".3f"),
            ArtifactDecl("calibration_plot", ArtifactKind.FIGURE, "out/calibration.png")
        ),
        inGit: Boolean = true,
        commit: String? = this.commit,
        dirty: Boolean = false,
        inputsHash: String? = "sha256:9f2b",
        runId: String? = this.runId,
        tests: List<ProducerTest> = emptyList(),
        repoRoot: String? = null
    ) = RunRecord(
        producerId = "calibration",
        script = script,
        inputs = inputs,
        artifacts = artifacts,
        exitCode = 0,
        envSignature = EnvSignature("3.12.4", "/home/ana/.venv/bin/python", "c0ffee11d00d"),
        timestamp = "2026-10-19T09:14:22.481Z",
        durationMs = 8120,
        runId = runId,
        inputsHash = inputsHash,
        outputsHash = mapOf("calibration_error" to "sha256:41d0", "calibration_plot" to "sha256:77aa"),
        producedAtCommit = commit,
        producedAt = "2026-10-19T09:14:30.002Z",
        producedDirty = dirty,
        inGit = inGit,
        repoRoot = repoRoot,
        tests = tests
    )

    private val schema by lazy {
        // src/test/resources/run-export.schema.json, a copy of acadus-kb's schema.
        val text = javaClass.classLoader.getResource("run-export.schema.json")!!.readText()
        JsonSchemaCheck(Json.parseToJsonElement(text).jsonObject)
    }

    private fun assertMatchesSchema(text: String) {
        val errors = schema.errors(Json.parseToJsonElement(text))
        assertTrue(errors.toString(), errors.isEmpty())
    }

    private fun build(record: RunRecord, tests: List<ProducerTest> = emptyList(), project: String = "trust-study") =
        RunExportService.build(project, record, "file-id", tests, ExportVersion.V1)

    private fun assertRefused(contains: String, block: () -> Unit) {
        try {
            block()
            fail("expected a RunExportException containing '$contains'")
        } catch (e: RunExportException) {
            assertTrue(e.message, contains in e.message!!)
        }
    }

    // --- The file's content ---------------------------------------------------------------------

    fun testExportCarriesTheRunRecordsOwnNamesAndTheCamelCaseFingerprint() {
        val tests = listOf(ProducerTest(kbId, ideaId, 2))
        val text = RunExportService.encode(build(record(), tests))
        assertMatchesSchema(text)

        val json = Json.parseToJsonElement(text).jsonObject
        assertEquals("acadus-run/1", json["format"]!!.jsonPrimitive.content)
        assertEquals("trust-study", json["project"]!!.jsonPrimitive.content)
        val producer = json["producer"]!!.jsonObject
        assertEquals("calibration", producer["id"]!!.jsonPrimitive.content)
        assertEquals("scripts/calibration.py", producer["script"]!!.jsonPrimitive.content)
        val artifacts = producer["artifacts"]!!.toString()
        assertTrue(artifacts, "\"kind\":\"value\"" in artifacts && "\"selector\":\"\$.error\"" in artifacts)

        val run = json["run"]!!.jsonObject
        assertEquals(runId, run["run_id"]!!.jsonPrimitive.content)
        assertEquals(0, run["exit_code"]!!.jsonPrimitive.content.toInt())
        assertEquals(8120L, run["duration_ms"]!!.jsonPrimitive.content.toLong())
        assertEquals("c0ffee11d00d", run["env_signature"]!!.jsonObject["deps_hash"]!!.jsonPrimitive.content)
        assertFalse(text, "/home/ana" in text)
        assertTrue(run["in_git"]!!.jsonPrimitive.boolean)

        val fp = json["fingerprint"]!!.jsonObject
        assertEquals("sha256:9f2b", fp["inputsHash"]!!.jsonPrimitive.content)
        assertEquals(commit, fp["producedAtCommit"]!!.jsonPrimitive.content)
        assertEquals("2026-10-19T09:14:30.002Z", fp["producedAtIso"]!!.jsonPrimitive.content)
        assertEquals(setOf("calibration_error", "calibration_plot"), fp["outputsHash"]!!.jsonObject.keys)

        assertEquals("""[{"kb":"$kbId","idea":"$ideaId","version":2}]""", json["tests"]!!.toString())
    }

    fun testEveryFieldIsWrittenEvenAtItsDefault() {
        val json = Json.parseToJsonElement(RunExportService.encode(build(record(), emptyList()))).jsonObject

        // encodeDefaults: absent would also be accepted by acadus-kb, but explicit reads better.
        assertEquals(setOf("format", "project", "producer", "run", "fingerprint", "tests"), json.keys)
        assertEquals(
            setOf("run_id", "exit_code", "timestamp", "duration_ms", "env_signature", "timed_out", "cancelled", "in_git"),
            json["run"]!!.jsonObject.keys
        )
        // The interpreter's path belongs to one machine and is not exported.
        assertEquals(setOf("python_version", "deps_hash"), json["run"]!!.jsonObject["env_signature"]!!.jsonObject.keys)
        assertEquals(
            setOf("producerId", "inputsHash", "outputsHash", "producedAtCommit", "producedAtIso", "producedDirty"),
            json["fingerprint"]!!.jsonObject.keys
        )
        assertEquals("[]", json["tests"]!!.toString())
    }

    fun testSchemaCheckCatchesAWrongFile() {
        val text = RunExportService.encode(build(record(commit = commit)))
        val broken = text.replace(commit, commit.take(7)).replace("acadus-run/1", "acadus-run/2")
        val errors = schema.errors(Json.parseToJsonElement(broken))
        assertEquals(errors.toString(), 2, errors.size)
    }

    fun testProjectOutsideGitHasANullCommitAndInGitFalse() {
        val text = RunExportService.encode(build(record(inGit = false, commit = null)))
        assertMatchesSchema(text)
        val json = Json.parseToJsonElement(text).jsonObject
        assertEquals(false, json["run"]!!.jsonObject["in_git"]!!.jsonPrimitive.boolean)
        assertEquals(JsonNull, json["fingerprint"]!!.jsonObject["producedAtCommit"])
    }

    fun testDirtyTreeKeepsItsCommitAndAFlagAndNoCommitIsAllowedWhenDirty() {
        val dirty = build(record(dirty = true))
        assertEquals(commit, dirty.fingerprint.producedAtCommit)
        assertTrue(dirty.fingerprint.producedDirty)

        val unborn = build(record(commit = null, dirty = true))
        assertNull(unborn.fingerprint.producedAtCommit)
        assertMatchesSchema(RunExportService.encode(unborn))
    }

    fun testCleanTreeWithoutACommitIsRefused() {
        assertRefused("no commit") { build(record(commit = null, dirty = false)) }
    }

    fun testAbbreviatedCommitIsRefusedAndAnUpperCaseOneIsLowered() {
        assertRefused("full object id") { build(record(commit = commit.take(7))) }
        assertEquals(commit, build(record(commit = commit.uppercase())).fingerprint.producedAtCommit)
    }

    fun testRecordWithoutAFingerprintIsRefused() {
        assertRefused("no fingerprint") { build(record(inputsHash = null)) }
    }

    fun testOutputHashesOfUndeclaredArtifactsAreLeftOut() {
        val withExtra = record().copy(outputsHash = record().outputsHash + ("ghost" to "sha256:00"))
        assertEquals(setOf("calibration_error", "calibration_plot"), build(withExtra).fingerprint.outputsHash.keys)
    }

    fun testOlderRecordUsesItsFileNameAsTheRunId() {
        assertEquals("file-id", build(record(runId = null)).run.runId)
    }

    fun testNoOptionalValueIsWrittenAsNullAndOnlyTheCommitMayBe() {
        val sparse = RunRecord(
            producerId = "calibration",
            script = "scripts/calibration.py",
            artifacts = listOf(ArtifactDecl("calibration_plot", ArtifactKind.FIGURE, "out/calibration.png")),
            runId = runId,
            inputsHash = "sha256:9f2b",
            inGit = false
        )
        val text = RunExportService.encode(build(sparse, listOf(ProducerTest(null, ideaId, 1))))
        assertMatchesSchema(text)

        fun nulls(e: kotlinx.serialization.json.JsonElement, at: String): List<String> = when (e) {
            is JsonNull -> listOf(at)
            is kotlinx.serialization.json.JsonObject -> e.flatMap { (k, v) -> nulls(v, "$at/$k") }
            is kotlinx.serialization.json.JsonArray -> e.flatMapIndexed { i, v -> nulls(v, "$at/$i") }
            else -> emptyList()
        }
        assertEquals(listOf("/fingerprint/producedAtCommit"), nulls(Json.parseToJsonElement(text), ""))
        val json = Json.parseToJsonElement(text).jsonObject
        assertFalse("kb" in kotlinx.serialization.json.JsonArray(json["tests"]!!.let { it as kotlinx.serialization.json.JsonArray }).first().jsonObject)
        assertFalse("timestamp" in json["run"]!!.jsonObject)
        assertFalse("env_signature" in json["run"]!!.jsonObject)
    }

    fun testRecordWithoutAScriptIsRefused() {
        assertRefused("no script recorded") { build(record(script = null)) }
        assertRefused("no script recorded") { build(record(script = "  ")) }
    }

    fun testNestedRepositoryIsNamedInTheRunOnlyWhenItIsInsideTheProject() {
        val nested = build(record(repoRoot = "tools/inner"))
        assertEquals("tools/inner", nested.run.repo)
        assertMatchesSchema(RunExportService.encode(nested))
        assertNull(build(record()).run.repo)
        assertNull(build(record(repoRoot = "../elsewhere")).run.repo)
        assertNull(build(record(repoRoot = "/abs")).run.repo)
    }

    // --- Names, paths, limits -------------------------------------------------------------------

    fun testProjectNameIsSanitized() {
        assertEquals("trust-study", RunExportService.projectName("trust-study"))
        assertEquals("My-Paper-2", RunExportService.projectName("My Paper 2"))
        assertEquals("a-b", RunExportService.projectName("a/b"))
        assertEquals("paper", RunExportService.projectName("--.paper"))
        assertEquals("project", RunExportService.projectName("   "))
        assertEquals(128, RunExportService.projectName("x".repeat(300)).length)
        assertTrue(RunExportService.NAME.matches(RunExportService.projectName("\u00dcberraschung (v2)")))
    }

    fun testAbsolutePathsAndPathsThatEscapeAreRefused() {
        assertRefused("absolute") { build(record(script = "/home/ana/scripts/x.py")) }
        assertRefused("absolute") { build(record(script = "C:\\work\\x.py")) }
        assertRefused("absolute") { build(record(inputs = listOf("/data/x.csv"))) }
        assertRefused("'..'") { build(record(inputs = listOf("../data/x.csv"))) }
        assertRefused("'..'") { build(record(inputs = listOf("data/../../x.csv"))) }
        assertRefused("absolute") { build(record(artifacts = listOf(ArtifactDecl("a", ArtifactKind.FIGURE, "/tmp/a.png")))) }
        assertRefused("'..'") { build(record(artifacts = listOf(ArtifactDecl("a", ArtifactKind.FIGURE, "out/../../a.png")))) }
    }

    fun testBackslashesBecomeForwardSlashes() {
        assertEquals(listOf("data/sessions.csv"), build(record(inputs = listOf("data\\sessions.csv"))).producer.inputs)
    }

    fun testIdsOutsideTheNameRuleAreRefused() {
        assertRefused("producer id") { build(record().copy(producerId = "bad/id")) }
        assertRefused("run id") { build(record(runId = "../escape")) }
        assertRefused("artifact id") { build(record(artifacts = listOf(ArtifactDecl("has space", ArtifactKind.FIGURE, "a.png")))) }
    }

    fun testCountLimitsAreEnforced() {
        val many = (1..201).map { ArtifactDecl("a$it", ArtifactKind.FIGURE, "out/a$it.png") }
        assertRefused("201 artifacts") { build(record(artifacts = many)) }
        assertRefused("1001 inputs") { build(record(inputs = (1..1001).map { "data/$it.csv" })) }
    }

    fun testOldRunRecordStillParsesButCannotBeExported() {
        val old = """
            {"producer_id":"train","script":"scripts/train.py","inputs":["data/raw.csv"],
             "artifacts":[{"id":"acc","kind":"value","path":"results/metrics.json","selector":"${'$'}.accuracy"}],
             "exit_code":0,"timestamp":"2026-06-21T10:00:00","duration_ms":1200,"stdout_file":"train.out"}
        """.trimIndent()

        val record = Json { ignoreUnknownKeys = true }.decodeFromString<RunRecord>(old)

        assertEquals("train", record.producerId)
        assertNull(record.runId)
        assertNull(record.inputsHash)
        assertTrue(record.outputsHash.isEmpty())
        assertNull(record.producedAtCommit)
        assertNull(record.producedAt)
        assertFalse(record.producedDirty)
        assertTrue(record.inGit)
        assertRefused("Run the producer again") { RunExportService.build("p", record, "train-2026", emptyList()) }
    }

    // --- Refusal codes and the format versions --------------------------------------------------

    private fun assertCode(code: String, block: () -> Unit) {
        try {
            block()
            fail("expected a refusal with code $code")
        } catch (e: RunExportException) {
            assertEquals(e.message, code, e.code)
        }
    }

    private fun buildV2(record: RunRecord) = RunExportService.build("trust-study", record, "file-id", record.tests, ExportVersion.V2)

    fun testEveryRefusalHasItsStableCode() {
        assertCode("invalid-name") { build(record().copy(producerId = "bad/id")) }
        assertCode("invalid-name") { build(record(runId = "../escape")) }
        assertCode("invalid-name") { build(record(artifacts = listOf(ArtifactDecl("has space", ArtifactKind.FIGURE, "a.png")))) }
        assertCode("no-fingerprint") { build(record(inputsHash = null)) }
        assertCode("no-fingerprint") { build(record(inputsHash = "  ")) }
        assertCode("inputs-hash-too-long") { build(record(inputsHash = "sha256:" + "a".repeat(300))) }
        assertCode("path-invalid") { build(record(inputs = listOf(""))) }
        assertCode("path-invalid") { build(record(script = "x".repeat(501))) }
        assertCode("path-absolute") { build(record(script = "/home/ana/scripts/x.py")) }
        assertCode("path-absolute") { build(record(script = "C:\\work\\x.py")) }
        assertCode("path-escapes") { build(record(inputs = listOf("data/../../x.csv"))) }
        assertCode("too-many-artifacts") { build(record(artifacts = (1..201).map { ArtifactDecl("a$it", ArtifactKind.FIGURE, "out/a$it.png") })) }
        assertCode("too-many-inputs") { build(record(inputs = (1..1001).map { "data/$it.csv" })) }
        assertCode("no-script") { build(record(script = null)) }
        assertCode("no-commit-clean-tree") { build(record(commit = null)) }
        assertCode("bad-commit") { build(record(commit = "0123456")) }
        assertCode("too-many-tests") { build(record(), tests = (1..101).map { ProducerTest(null, ideaId, it) }) }
    }

    fun testARunThatHasNotFinishedIsRefusedWithNotFinished() {
        for (state in listOf("queued", "running", "lost")) {
            assertCode("not-finished") { buildV2(record().copy(state = state)) }
            assertCode("not-finished") { build(record().copy(state = state)) }
        }
        // Failed and cancelled runs are exportable: acadus-kb decides whether to record them.
        for (state in listOf("finished", "failed", "cancelled")) assertEquals(state, buildV2(record().copy(state = state)).run.state)
    }

    fun testTheChecksRunInTheSpecsOrder() {
        // A bad id wins over everything after it, and not-finished over a missing fingerprint.
        assertCode("invalid-name") { buildV2(record(inputsHash = null, script = null).copy(producerId = "bad/id", state = "running")) }
        assertCode("not-finished") { buildV2(record(inputsHash = null, script = null).copy(state = "running")) }
        assertCode("no-fingerprint") { buildV2(record(inputsHash = null, script = null)) }
        assertCode("no-script") { buildV2(record(script = null, commit = null)) }
    }

    fun testExportVersionIsSelectableAndVersion1KeepsItsKeys() {
        val rec = record(dirty = true).copy(
            runner = "acadus-exp", state = "failed", experimentId = "exp-1", seed = 7,
            params = kotlinx.serialization.json.JsonObject(mapOf("lr" to kotlinx.serialization.json.JsonPrimitive(0.1))),
            environmentIdentity = com.jetbrains.acadus.model.EnvironmentIdentity("docker", "image=sha256:" + "d".repeat(64),
                kotlinx.serialization.json.JsonObject(mapOf("tag" to kotlinx.serialization.json.JsonPrimitive("x:1")))),
            patchHash = "sha256:" + "e".repeat(64),
            target = Json.parseToJsonElement("""{"name":"c","host":{"kind":"ssh","alias":"secret"},"scheduler":{"kind":"slurm","partition":"gpu"},"environment":{"kind":"docker","image":"x:1"}}""").jsonObject
        )

        val one = Json.parseToJsonElement(RunExportService.encode(build(rec))).jsonObject
        val two = Json.parseToJsonElement(RunExportService.encode(buildV2(rec))).jsonObject

        assertEquals("acadus-run/1", one["format"]!!.jsonPrimitive.content)
        assertEquals("acadus-run/2", two["format"]!!.jsonPrimitive.content)
        val runKeys1 = one["run"]!!.jsonObject.keys
        assertEquals(setOf("run_id", "exit_code", "timestamp", "duration_ms", "env_signature", "timed_out", "cancelled", "in_git"), runKeys1)
        assertEquals(setOf("producerId", "inputsHash", "outputsHash", "producedAtCommit", "producedAtIso", "producedDirty"), one["fingerprint"]!!.jsonObject.keys)
        // Everything /1 has, /2 has under the same name and value.
        for (k in runKeys1) assertEquals(k, one["run"]!!.jsonObject[k], two["run"]!!.jsonObject[k])
        val run = two["run"]!!.jsonObject
        assertEquals("acadus-exp", run["runner"]!!.jsonPrimitive.content)
        assertEquals("failed", run["state"]!!.jsonPrimitive.content)
        assertEquals("exp-1", run["experiment_id"]!!.jsonPrimitive.content)
        assertEquals("7", run["seed"]!!.jsonPrimitive.content)
        assertEquals("""{"lr":0.1}""", run["params"].toString())
        // Only the kind and the identity of the environment, never its details.
        assertEquals("""{"kind":"docker","identity":"image=sha256:${"d".repeat(64)}"}""", run["environment_identity"].toString())
        // The target keeps its name and the kinds, no alias, partition, or image.
        assertEquals("""{"name":"c","host":{"kind":"ssh"},"scheduler":{"kind":"slurm"},"environment":{"kind":"docker"}}""", run["target"].toString())
        val fp = two["fingerprint"]!!.jsonObject
        assertEquals("2", fp["fingerprintVersion"]!!.jsonPrimitive.content)
        assertEquals("sha256:" + "e".repeat(64), fp["patchHash"]!!.jsonPrimitive.content)
    }

    fun testVersion2OfAPlainBuiltInRunLeavesOutWhatItDoesNotHave() {
        val two = Json.parseToJsonElement(RunExportService.encode(buildV2(record()))).jsonObject
        val run = two["run"]!!.jsonObject

        assertEquals("built-in", run["runner"]!!.jsonPrimitive.content)
        assertEquals("finished", run["state"]!!.jsonPrimitive.content)
        for (k in listOf("experiment_id", "seed", "params", "target")) assertFalse(k, run.containsKey(k))
        // A record with only a version 1 signature gets the identity the spec derives from it.
        assertEquals("""{"kind":"bare","identity":"lock=c0ffee11d00d;python=3.12.4"}""", run["environment_identity"].toString())
        assertFalse(two["fingerprint"]!!.jsonObject.containsKey("patchHash"))
        assertFalse(RunExportService.encode(buildV2(record())).contains("/home"))
    }

    fun testSelectedVersionIsWhatTheServiceWrites() {
        writeProject()

        val two = RunExportService(project).export(runId)
        assertEquals("acadus-run/2", two.export.format)
        assertEquals("acadus-run/2", Json.parseToJsonElement(two.file.readText()).jsonObject["format"]!!.jsonPrimitive.content)

        val one = RunExportService(project).export(runId, ExportVersion.V1)
        assertEquals("acadus-run/1", Json.parseToJsonElement(one.file.readText()).jsonObject["format"]!!.jsonPrimitive.content)
        assertEquals(listOf("$runId.json"), one.file.parentFile.list()!!.toList())
    }

    fun testExportOverTheSizeLimitIsRefusedWithTooLarge() {
        val big = record().copy(params = kotlinx.serialization.json.JsonObject(mapOf("pad" to kotlinx.serialization.json.JsonPrimitive("x".repeat(1_100_000)))))

        assertCode("too-large") { RunExportService.encodeWithinLimit(buildV2(big)) }
    }

    // --- The file on disk -----------------------------------------------------------------------

    private fun writeProject(manifest: String? = null, rec: RunRecord = record()) {
        File(baseDir, ".acadus/runs").mkdirs()
        File(baseDir, ".acadus/runs/${rec.runId ?: runId}.json").writeText(Json { encodeDefaults = true }.encodeToString(rec))
        if (manifest != null) File(baseDir, ".acadus/manifest.yaml").writeText(manifest)
    }

    override fun tearDown() {
        try {
            File(baseDir, ".acadus").deleteRecursively()
        } finally {
            super.tearDown()
        }
    }

    fun testServiceWritesTheFileUnderExportsAndTakesTestsFromTheRecordNotTheManifest() {
        writeProject(
            // The manifest changed after the run: it now declares another version, which must not leak into the export.
            "version: 1\nproducers:\n  - id: calibration\n    script: scripts/calibration.py\n" +
                "    tests: [{idea: $ideaId, version: 9}]\n" +
                "    artifacts: [{id: calibration_plot, kind: figure, path: out/calibration.png}]\n",
            record(tests = listOf(ProducerTest(kbId, ideaId, 2)))
        )

        val exported = RunExportService(project).export(runId, ExportVersion.V1)

        assertEquals(File(baseDir, ".acadus/exports/$runId.json").canonicalPath, exported.file.canonicalPath)
        val text = exported.file.readText()
        assertEquals(text.toByteArray().size, exported.bytes)
        assertMatchesSchema(text)
        assertEquals(listOf(ProducerTest(kbId, ideaId, 2)), exported.export.tests)
        assertEquals(2, exported.export.producer.artifacts.size)
    }

    fun testProjectNameIsTheManifestsOrTheFolderNotTheIdeProjectName() {
        writeProject()
        assertEquals(RunExportService.projectName(baseDir.name), RunExportService(project).export(runId).export.project)

        writeProject("version: 1\nproject: Trust Study 2026\nproducers: []\n")
        assertEquals("Trust-Study-2026", RunExportService(project).export(runId).export.project)
    }

    fun testExportOfARecordWithoutTestsHasEmptyTests() {
        writeProject("version: 1\nproducers:\n  - id: calibration\n    script: scripts/calibration.py\n    tests: [{idea: $ideaId, version: 2}]\n    artifacts: [{id: a, kind: figure, path: a.png}]\n")

        assertEquals(emptyList<ProducerTest>(), RunExportService(project).export(runId).export.tests)
    }

    fun testExportingAgainGivesTheSameFile() {
        writeProject()
        val first = RunExportService(project).export(runId).file.readText()
        assertEquals(first, RunExportService(project).export(runId).file.readText())
    }

    fun testUnknownRunAndBadRunIdAreRefused() {
        writeProject()
        assertRefused("No run") { RunExportService(project).export("nothing-2026") }
        assertRefused("not a run id") { RunExportService(project).export("../../etc/passwd") }
    }

    fun testRecordWithoutARunIdIsFoundByFileName() {
        writeProject(rec = record(runId = null))
        File(baseDir, ".acadus/runs/$runId.json").writeText(Json { encodeDefaults = true }.encodeToString(record(runId = null)))

        assertEquals(runId, RunExportService(project).export(runId).export.run.runId)
    }

    fun testExportOverTheSizeLimitIsRefusedAndNothingIsWritten() {
        assertEquals(1_000_000, RunExportService.MAX_BYTES)
        val huge = record(artifacts = listOf(ArtifactDecl("a", ArtifactKind.VALUE, "out/a.json", "s".repeat(RunExportService.MAX_BYTES))))
        writeProject(rec = huge)

        assertRefused("limit") { RunExportService(project).export(runId) }
        assertFalse(File(baseDir, ".acadus/exports/$runId.json").exists())
    }
}
