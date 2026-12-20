package com.jetbrains.acadus.engine

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import com.jetbrains.acadus.model.ArtifactDecl
import com.jetbrains.acadus.model.ArtifactKind
import com.jetbrains.acadus.model.Producer
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.yaml.snakeyaml.Yaml
import java.io.File

/** Manifest version 2: the run block, params, params_style, and target are parsed, kept, and survive a rewrite by the plugin. */
class ManifestV2Test : BasePlatformTestCase() {

    private fun parse(yaml: String) = ArtifactManifestParser(project).parseYamlContent(yaml.trimIndent(), "manifest.yaml")

    fun testAVersionTwoManifestWithAPythonRunBlockGivesTheBuiltInRunnerWhatItNeeds() {
        val result = parse("""
            version: 2
            producers:
              - id: train
                run: {kind: python, script: scripts/train.py, interpreter: .venv/bin/python, args: [--fast, data/in.csv]}
                params:
                  lr: {default: 0.1}
                  epochs: {default: 10, type: int}
                  model: {default: small, choices: [small, large]}
                  seed: 7
                  tag: {type: str}
                params_style: env
                target: cluster
                env: {A: "1"}
                cwd: work
                artifacts:
                  - {id: acc, kind: value, path: out/m.json, selector: "$.acc"}
        """)

        assertEquals(emptyList<Any>(), result.problems)
        val p = result.producers.single()
        assertEquals("scripts/train.py", p.script)
        assertEquals(".venv/bin/python", p.interpreter)
        assertEquals(listOf("--fast", "data/in.csv"), p.args)
        assertEquals(mapOf("A" to "1"), p.env)
        assertEquals("work", p.cwd)
        assertEquals("python", p.runKind)
        assertTrue(p.runsOnBuiltIn)
        assertEquals("env", p.paramsStyle)
        assertEquals("cluster", p.target)
        // The declarations are kept as written, including a bare default and an undefaulted one.
        assertEquals(setOf("lr", "epochs", "model", "seed", "tag"), p.params!!.keys)
        assertEquals("0.1", p.params!!["lr"]!!.jsonObject["default"]!!.jsonPrimitive.content)
        assertEquals("10", p.params!!["epochs"]!!.jsonObject["default"]!!.jsonPrimitive.content)
        assertEquals("7", p.params!!["seed"]!!.jsonPrimitive.content)
        assertEquals(listOf("small", "large"), p.params!!["model"]!!.jsonObject["choices"]!!.jsonArray.map { it.jsonPrimitive.content })
        assertEquals(".venv/bin/python", p.run!!["interpreter"]!!.jsonPrimitive.content)
    }

    fun testACommandProducerIsKeptAndRunsOnAcadusExpOnly() {
        val result = parse("""
            version: 2
            producers:
              - id: prep
                run: {kind: command, argv: [make, data]}
                artifacts: [{id: d, kind: figure, path: out/d.png}]
              - id: shellp
                run: {kind: command, shell: "make data && python prep.py"}
                artifacts: [{id: e, kind: figure, path: out/e.png}]
        """)

        assertEquals(emptyList<Any>(), result.problems)
        val (argv, shell) = result.producers
        assertEquals("", argv.script)
        assertEquals("command", argv.runKind)
        assertFalse(argv.runsOnBuiltIn)
        assertEquals("make data", argv.runSummary)
        assertEquals("make data && python prep.py", shell.runSummary)
        assertEquals("make", argv.run!!["argv"]!!.jsonArray.first().jsonPrimitive.content)
    }

    fun testAnOtherKindIsKeptAsWritten() {
        val result = parse("""
            version: 2
            producers:
              - id: nb
                run: {kind: notebook, path: a.ipynb, cells: [1, 2]}
                artifacts: [{id: d, kind: figure, path: out/d.png}]
        """)
        assertEquals(emptyList<Any>(), result.problems)
        val p = result.producers.single()
        assertEquals("notebook", p.runKind)
        assertEquals("a.ipynb", p.run!!["path"]!!.jsonPrimitive.content)
        assertEquals(2, p.run!!["cells"]!!.jsonArray.size)
        assertFalse(p.runsOnBuiltIn)
    }

    fun testScriptStaysTheShorthandAndVersionTwoStillReadsVersionOneFields() {
        val result = parse("""
            version: 2
            producers:
              - id: train
                script: scripts/train.py
                interpreter: python3
                args: [--x]
                artifacts: [{id: a, kind: figure, path: out/a.png}]
        """)
        assertEquals(emptyList<Any>(), result.problems)
        val p = result.producers.single()
        assertNull(p.run)
        assertEquals("scripts/train.py", p.script)
        assertEquals("python3", p.interpreter)
        assertEquals(listOf("--x"), p.args)
        assertNull(p.params)
        assertNull(p.target)
    }

    fun testAVersionOneManifestIsUnchangedAndV2KeysInItAreReported() {
        val result = parse("""
            version: 1
            producers:
              - id: train
                script: scripts/train.py
                target: cluster
                params: {lr: 0.1}
                artifacts: [{id: a, kind: figure, path: out/a.png}]
        """)
        val p = result.producers.single()
        assertNull(p.target)
        assertNull(p.params)
        assertEquals(listOf("Producer 'train' has 'params', which needs manifest version 2", "Producer 'train' has 'target', which needs manifest version 2"), result.problems.map { it.message }.sorted())
    }

    fun testScriptAndRunTogetherAreReportedAndRunWins() {
        val result = parse("""
            version: 2
            producers:
              - id: train
                script: old.py
                run: {kind: python, script: new.py}
                artifacts: [{id: a, kind: figure, path: out/a.png}]
        """)
        assertEquals(listOf("Producer 'train' has both 'script' and 'run'; 'run' is used"), result.problems.map { it.message })
        assertEquals("new.py", result.producers.single().script)
    }

    fun testBadRunBlocksAndFieldsAreReportedAndTheProducerSkippedOrCleaned() {
        val result = parse("""
            version: 2
            producers:
              - id: nokind
                run: {script: a.py}
                artifacts: [{id: a, kind: figure, path: out/a.png}]
              - id: noscript
                run: {kind: python}
                artifacts: [{id: b, kind: figure, path: out/b.png}]
              - id: notmap
                run: python
                artifacts: [{id: c, kind: figure, path: out/c.png}]
              - id: badstyle
                run: {kind: python, script: s.py}
                params_style: shout
                params: [1, 2]
                target: ""
                artifacts: [{id: d, kind: figure, path: out/d.png}]
        """)
        assertEquals(listOf("badstyle"), result.producers.map { it.id })
        val bad = result.producers.single()
        assertNull(bad.paramsStyle)
        assertNull(bad.params)
        assertNull(bad.target)
        val messages = result.problems.map { it.message }
        assertTrue(messages.toString(), "'run' in producer 'nokind' missing 'kind'" in messages)
        assertTrue("'run' of kind python in producer 'noscript' missing 'script'" in messages)
        assertTrue("'run' in producer 'notmap' must be a map" in messages)
        assertTrue("'params_style' in producer 'badstyle' must be one of args, env, both" in messages)
        assertTrue("'params' in producer 'badstyle' must be a map" in messages)
        assertTrue("'target' in producer 'badstyle' must be a target name" in messages)
    }

    fun testAnUnsupportedVersionIsReportedAndParsedAsVersionTwo() {
        val result = parse("""
            version: 3
            producers:
              - id: p
                run: {kind: command, argv: [x]}
                artifacts: [{id: a, kind: figure, path: out/a.png}]
        """)
        assertEquals(listOf("Unsupported manifest version: 3"), result.problems.map { it.message })
        assertEquals(1, result.producers.size)
    }

    fun testAVersionTwoManifestWithAFloatLikeVersionIsStillRead() {
        assertTrue(parse("version: 2.0\nproducers: []\n").problems.isEmpty())
        assertTrue(parse("version: 1.0\nproducers: []\n").problems.isEmpty())
        assertEquals(1, parse("version: 'two'\nproducers: []\n").problems.size)
    }

    fun testTheCommandProducerFingerprintDoesNotNeedAScript() {
        val producer = parse("""
            version: 2
            producers:
              - id: prep
                run: {kind: command, argv: [make]}
                inputs: [data/raw.csv]
                artifacts: [{id: d, kind: figure, path: out/d.png}]
        """).producers.single()
        myFixture.addFileToProject("data/raw.csv", "a\n1\n")

        val hash = FingerprintService(project).inputsHash(producer)

        assertTrue(hash, hash.startsWith("sha256:"))
    }

    // --- rewrites by the plugin keep what it does not know ---------------------------------------

    private var scratch: File? = null

    override fun tearDown() {
        try {
            scratch?.deleteRecursively()
        } finally {
            super.tearDown()
        }
    }

    /** The light fixture's project folder is in memory, but the write service goes through java.io: point it at a scratch folder. */
    private fun writeManifest(text: String): File {
        val file = File(java.nio.file.Files.createTempDirectory("acadus-manifest-v2").toFile().also { scratch = it }, ".acadus/manifest.yaml")
        file.parentFile.mkdirs()
        file.writeText(text.trimIndent())
        return file
    }

    private fun service(file: File) = object : ManifestWriteService(project) {
        override fun manifestFile(): File = file
    }

    fun testDeclaringAnArtifactKeepsEveryVersionTwoKey() {
        val file = writeManifest("""
            version: 2
            project: my-paper
            future_top_level: {a: 1}
            producers:
              - id: train
                run: {kind: python, script: scripts/train.py, interpreter: .venv/bin/python}
                params:
                  lr: {default: 0.1, description: learning rate}
                params_style: both
                target: cluster
                future_producer_key: [x, y]
                artifacts:
                  - {id: acc, kind: value, path: out/m.json, selector: "$.acc"}
              - id: prep
                run: {kind: command, shell: "make data"}
                artifacts: [{id: d, kind: figure, path: out/d.png}]
        """)
        try {
            service(file).declareArtifact("", "train", ArtifactDecl("f1", ArtifactKind.VALUE, "out/m.json", "$.f1", ".3f"))

            val doc = Yaml().load<Map<String, Any>>(file.readText())
            assertEquals(2, doc["version"])
            assertEquals("my-paper", doc["project"])
            assertEquals(mapOf("a" to 1), doc["future_top_level"])
            val producers = doc["producers"] as List<*>
            val train = producers[0] as Map<*, *>
            assertEquals(mapOf("kind" to "python", "script" to "scripts/train.py", "interpreter" to ".venv/bin/python"), train["run"])
            assertEquals(mapOf("lr" to mapOf("default" to 0.1, "description" to "learning rate")), train["params"])
            assertEquals("both", train["params_style"])
            assertEquals("cluster", train["target"])
            assertEquals(listOf("x", "y"), train["future_producer_key"])
            assertNull("no script shorthand was added next to run", train["script"])
            assertEquals(listOf("acc", "f1"), (train["artifacts"] as List<*>).map { (it as Map<*, *>)["id"] })
            val prep = producers[1] as Map<*, *>
            assertEquals(mapOf("kind" to "command", "shell" to "make data"), prep["run"])
        } finally {
            file.delete()
        }
    }

    fun testRegisteringAProducerIntoAVersionTwoManifestKeepsItsVersion() {
        val file = writeManifest("""
            version: 2
            producers:
              - id: prep
                run: {kind: command, argv: [make]}
                artifacts: [{id: d, kind: figure, path: out/d.png}]
        """)
        try {
            service(file).registerProducer(
                Producer(id = "train", script = "scripts/train.py", artifacts = listOf(ArtifactDecl("a", ArtifactKind.FIGURE, "out/a.png")))
            )

            val doc = Yaml().load<Map<String, Any>>(file.readText())
            assertEquals(2, doc["version"])
            val producers = doc["producers"] as List<*>
            assertEquals(listOf("prep", "train"), producers.map { (it as Map<*, *>)["id"] })
            assertEquals("scripts/train.py", (producers[1] as Map<*, *>)["script"])
            assertEquals(mapOf("kind" to "command", "argv" to listOf("make")), (producers[0] as Map<*, *>)["run"])
        } finally {
            file.delete()
        }
    }
}
