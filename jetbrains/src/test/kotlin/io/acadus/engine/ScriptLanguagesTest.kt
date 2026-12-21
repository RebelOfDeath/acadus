package io.acadus.engine

import com.intellij.testFramework.fixtures.BasePlatformTestCase
import io.acadus.adapters.ExecutionService
import io.acadus.model.ArtifactDecl
import io.acadus.model.ArtifactKind
import io.acadus.model.Producer
import io.acadus.settings.AcadusProjectSettings
import org.yaml.snakeyaml.Yaml
import java.io.File
import java.nio.file.Files

/** The run kinds r, julia, matlab, octave and stata: parsing, the built-in runner's refusal, Register Producer's manifest write, and detection without the Python plugin. */
class ScriptLanguagesTest : BasePlatformTestCase() {

    private var scratch: File? = null

    override fun tearDown() {
        try {
            scratch?.deleteRecursively()
        } finally {
            super.tearDown()
        }
    }

    private fun parse(yaml: String) = ArtifactManifestParser(project).parseYamlContent(yaml.trimIndent(), "manifest.yaml")

    private fun manifestFile(text: String? = null): File {
        val dir = Files.createTempDirectory("acadus-languages").toFile().also { scratch = it }
        val file = File(dir, ".acadus/manifest.yaml")
        file.parentFile.mkdirs()
        if (text != null) file.writeText(text.trimIndent())
        return file
    }

    private fun service(file: File) = object : ManifestWriteService(project) {
        override fun manifestFile(): File = file
    }

    // --- parsing ---

    fun testEachInterpretedKindGivesItsScriptToTheProducer() {
        val kinds = listOf("r" to "scripts/fit.R", "julia" to "scripts/fit.jl", "matlab" to "scripts/fit.m", "octave" to "scripts/fit.m", "stata" to "scripts/fit.do")
        for ((kind, script) in kinds) {
            val result = parse("""
                version: 2
                producers:
                  - id: fit
                    run: {kind: $kind, script: $script, args: [--fast]}
                    artifacts:
                      - {id: fig, kind: figure, path: out/fig.png}
            """)
            assertEquals(kind, emptyList<Any>(), result.problems)
            val p = result.producers.single()
            assertEquals(kind, script, p.script)
            assertEquals(kind, kind, p.runKind)
            assertEquals(kind, listOf("--fast"), p.args)
            assertEquals(kind, "project", p.interpreter)
            assertEquals(kind, script, p.runSummary)
            assertFalse("the built-in runner runs Python only: $kind", p.runsOnBuiltIn)
        }
    }

    fun testADeclaredInterpreterIsKept() {
        val p = parse("""
            version: 2
            producers:
              - id: fit
                run: {kind: r, script: fit.R, interpreter: /opt/R/bin/Rscript}
                artifacts: [{id: fig, kind: figure, path: out/fig.png}]
        """).producers.single()
        assertEquals("/opt/R/bin/Rscript", p.interpreter)
    }

    fun testAnInterpretedKindWithoutAScriptIsAProblem() {
        val result = parse("""
            version: 2
            producers:
              - id: fit
                run: {kind: julia}
                artifacts: [{id: fig, kind: figure, path: out/fig.png}]
        """)
        assertTrue(result.producers.isEmpty())
        assertTrue(result.problems.single().message.contains("kind julia"))
    }

    fun testMatlabAndStataTakeParametersFromTheEnvironmentOnly() {
        for ((kind, style, problem) in listOf(
            Triple("matlab", "args", true), Triple("matlab", "both", true), Triple("matlab", "env", false),
            Triple("stata", "both", true), Triple("octave", "args", false), Triple("r", "both", false)
        )) {
            val script = if (kind == "stata") "fit.do" else "fit.m"
            val result = parse("""
                version: 2
                producers:
                  - id: fit
                    run: {kind: $kind, script: $script}
                    params_style: $style
                    artifacts: [{id: fig, kind: figure, path: out/fig.png}]
            """)
            assertEquals("$kind $style", problem, result.problems.any { it.message == "'params_style' in producer 'fit' must be 'env' for a $kind run: parameters reach it as environment variables only" })
        }
    }

    fun testPythonAndCommandBlocksAreAsBefore() {
        val result = parse("""
            version: 2
            producers:
              - id: a
                run: {kind: python, script: a.py}
                artifacts: [{id: x, kind: figure, path: out/x.png}]
              - id: b
                run: {kind: command, argv: [make]}
                artifacts: [{id: y, kind: figure, path: out/y.png}]
        """)
        assertEquals(emptyList<Any>(), result.problems)
        assertTrue(result.producers[0].runsOnBuiltIn)
        assertFalse(result.producers[1].runsOnBuiltIn)
        assertEquals("", result.producers[1].script)
    }

    // --- the built-in runner's refusal ---

    fun testTheBuiltInRunnerNamesTheLanguageItRefuses() {
        val p = parse("""
            version: 2
            producers:
              - id: fit
                run: {kind: stata, script: fit.do}
                artifacts: [{id: fig, kind: figure, path: out/fig.png}]
        """).producers.single()
        val message = p.builtInRefusal()
        assertTrue(message, message.contains("runs Python scripts only"))
        assertTrue(message, message.contains("Stata script (kind stata)"))
        assertTrue(message, message.contains("Select acadus-exp as the runner"))

        val command = Producer(id = "c", script = "", artifacts = emptyList(), run = kotlinx.serialization.json.buildJsonObject { put("kind", kotlinx.serialization.json.JsonPrimitive("command")) })
        assertTrue(command.builtInRefusal().contains("runs a command command"))
    }

    // --- Register Producer's manifest write ---

    fun testRegisteringAnRScriptWritesARunBlockAndRaisesTheManifestToVersionTwo() {
        val file = manifestFile()
        service(file).registerProducer(
            Producer(id = "fit", script = "scripts/fit.R", artifacts = listOf(ArtifactDecl("fig_fit", ArtifactKind.FIGURE, "out/fit.png")))
        )
        val doc = Yaml().load<Map<String, Any>>(file.readText())
        assertEquals(2, doc["version"])
        val producer = (doc["producers"] as List<*>).single() as Map<*, *>
        assertEquals(mapOf("kind" to "r", "script" to "scripts/fit.R"), producer["run"])
        assertNull(producer["script"])
        assertEquals(emptyList<Any>(), parse(file.readText()).problems)
        assertEquals("scripts/fit.R", parse(file.readText()).producers.single().script)
    }

    fun testEachExtensionGetsItsKind() {
        for ((script, kind) in listOf("a.jl" to "julia", "a.do" to "stata", "a.m" to "matlab", "a.r" to "r")) {
            val file = manifestFile()
            service(file).registerProducer(Producer(id = "p", script = script, artifacts = listOf(ArtifactDecl("x", ArtifactKind.VALUE, "out/x.csv"))))
            val producer = ((Yaml().load<Map<String, Any>>(file.readText()))["producers"] as List<*>).single() as Map<*, *>
            assertEquals(script, kind, (producer["run"] as Map<*, *>)["kind"])
        }
    }

    fun testAPythonScriptIsStillTheScriptForm() {
        val file = manifestFile()
        service(file).registerProducer(
            Producer(id = "train", script = "scripts/train.py", artifacts = listOf(ArtifactDecl("a", ArtifactKind.FIGURE, "out/a.png")))
        )
        val doc = Yaml().load<Map<String, Any>>(file.readText())
        assertEquals(1, doc["version"])
        val producer = (doc["producers"] as List<*>).single() as Map<*, *>
        assertEquals("scripts/train.py", producer["script"])
        assertNull(producer["run"])
    }

    fun testDeclaringAnArtifactOnAJuliaScriptCreatesAJuliaProducer() {
        val file = manifestFile()
        service(file).declareArtifact("src/sim.jl", null, ArtifactDecl("fig_sim", ArtifactKind.FIGURE, "out/sim.png"))
        val doc = Yaml().load<Map<String, Any>>(file.readText())
        assertEquals(2, doc["version"])
        val producer = (doc["producers"] as List<*>).single() as Map<*, *>
        assertEquals("sim", producer["id"])
        assertEquals(mapOf("kind" to "julia", "script" to "src/sim.jl"), producer["run"])
    }

    fun testTheMPreferenceDefaultsToMatlabAndSwitchesToOctave() {
        assertEquals("matlab", AcadusProjectSettings.getInstance(project).languagesMPreference())
    }

    fun testTheOctavePreferenceDecidesTheKindOfAnMFile() {
        val settings = AcadusProjectSettings.getInstance(project)
        val saved = settings.state.languagesMPreference
        try {
            settings.state.languagesMPreference = "octave"
            val script = myFixture.addFileToProject("scripts/oct.m", "print('out/o.png', '-dpng')").virtualFile
            assertEquals(ScriptLanguage.OCTAVE, ScriptOutputs.languageOf(project, script))
            assertEquals(listOf("out/o.png"), ScriptOutputs.detect(project, script).map { it.path })

            val file = manifestFile()
            service(file).registerProducer(Producer(id = "oct", script = "scripts/oct.m", artifacts = listOf(ArtifactDecl("x", ArtifactKind.VALUE, "out/x.csv"))))
            val producer = ((Yaml().load<Map<String, Any>>(file.readText()))["producers"] as List<*>).single() as Map<*, *>
            assertEquals(mapOf("kind" to "octave", "script" to "scripts/oct.m"), producer["run"])

            settings.state.languagesMPreference = "something else"
            assertEquals("matlab", settings.languagesMPreference())
        } finally {
            settings.state.languagesMPreference = saved
        }
    }

    // --- detection without the Python plugin ---

    fun testDetectionInAnRScriptNeedsNoPythonPlugin() {
        val file = myFixture.addFileToProject("scripts/fit.R", "ggsave(\"out/fit.png\")\nwrite_csv(res, \"out/res.csv\") # saved\n").virtualFile
        assertTrue(ScriptOutputs.supports(ScriptLanguage.R))
        val found = ScriptOutputs.detect(project, file)
        assertEquals(listOf("out/fit.png", "out/res.csv"), found.map { it.path })
        assertEquals(listOf("fig_fit", "res"), found.map { it.suggestedId })
        assertEquals(listOf(1, 2), found.map { it.line })
    }

    fun testAnMFileIsReadAsMatlabByDefault() {
        val file = myFixture.addFileToProject("scripts/fit.m", "saveas(gcf, 'out/fit.png')").virtualFile
        assertEquals(ScriptLanguage.MATLAB, ScriptOutputs.languageOf(project, file))
        assertEquals(listOf("out/fit.png"), ScriptOutputs.detect(project, file).map { it.path })
    }

    fun testAFileOfAnotherTypeHasNoLanguage() {
        val file = myFixture.addFileToProject("notes.txt", "x").virtualFile
        assertNull(ScriptOutputs.languageOf(project, file))
        assertEquals(emptyList<ArtifactCandidate>(), ScriptOutputs.detect(project, file))
    }

    // --- the interpreter fallback ---

    fun testTheInterpreterFallsBackToTheProjectVirtualEnvironment() {
        val root = Files.createTempDirectory("acadus-venv").toFile().also { scratch = it }
        val service = project.getService(ExecutionService::class.java)
        assertNull(service.virtualEnvInterpreter(root.path))

        val venv = File(root, "venv/bin").also { it.mkdirs() }
        File(venv, "python").writeText("")
        assertEquals(File(venv, "python").path, service.virtualEnvInterpreter(root.path))

        // .venv wins over venv.
        val dotVenv = File(root, ".venv/bin").also { it.mkdirs() }
        File(dotVenv, "python").writeText("")
        assertEquals(File(dotVenv, "python").path, service.virtualEnvInterpreter(root.path))
        assertNull(service.virtualEnvInterpreter(null))
    }
}
