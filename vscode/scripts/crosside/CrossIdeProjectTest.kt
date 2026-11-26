package com.jetbrains.acadus.crosside

import com.intellij.openapi.application.WriteAction
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.EmptyProgressIndicator
import com.intellij.openapi.projectRoots.ProjectJdkTable
import com.intellij.openapi.roots.ProjectRootManager
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VfsUtil
import com.intellij.openapi.util.JDOMUtil
import com.intellij.util.xmlb.SkipDefaultsSerializationFilter
import com.intellij.util.xmlb.XmlSerializer
import org.jdom.Element
import com.intellij.testFramework.HeavyPlatformTestCase
import com.intellij.testFramework.replaceService
import com.jetbrains.acadus.adapters.AiRewriteService
import com.jetbrains.acadus.adapters.ExecutionService
import com.jetbrains.acadus.adapters.OverleafSyncAdapter
import com.jetbrains.acadus.adapters.VcsProvenanceService
import com.jetbrains.acadus.engine.FingerprintService
import com.jetbrains.acadus.engine.PropagationService
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.engine.StalenessDetector
import com.jetbrains.acadus.model.ArtifactKind
import com.jetbrains.acadus.model.RunRecords
import com.jetbrains.acadus.model.StaleReason
import com.jetbrains.acadus.settings.AcadusProjectSettings
import com.jetbrains.acadus.settings.AcadusRunnerSettings
import com.jetbrains.acadus.settings.RunnerKind
import com.intellij.openapi.projectRoots.impl.UnknownSdkType
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/**
 * Cross-IDE check for acadus-vscode (workstream I2). Scratch test: it lives in scripts/crosside/ of the
 * acadus-vscode repository and is copied into a clone of acadus-plugin, never into acadus-plugin itself.
 *
 * Two modes, chosen by ACADUS_CROSSIDE_MODE (the test does nothing when the variable is unset):
 *
 *  - `prepare`: copies the example project (ACADUS_CROSSIDE_EXAMPLE) into the test project, regenerates every
 *    producer with the plugin's own services (ExecutionService with the built-in runner, PropagationService,
 *    ProvenanceGraphService, FingerprintService, StalenessDetector), runs an Overleaf push against a local bare
 *    repository so the shadow clone and `.idea/acadus.xml` exist, saves the settings, and copies the result to
 *    ACADUS_CROSSIDE_PROJECT. The report goes to `<ACADUS_CROSSIDE_PROJECT>/../kotlin-prepare-report.json`.
 *  - `check`: copies ACADUS_CROSSIDE_PROJECT (as the TypeScript core left it) into the test project and checks, with
 *    the same services, that the plugin reads its graph.json, run records and values file and finds everything
 *    fresh. The report goes to `<ACADUS_CROSSIDE_PROJECT>/../kotlin-check-report.json`.
 *
 * ACADUS_CROSSIDE_PYTHON is the interpreter the project SDK points to (default: python3 on PATH, resolved).
 */
class CrossIdeProjectTest : HeavyPlatformTestCase() {

    private val mode = System.getenv("ACADUS_CROSSIDE_MODE")
    private val projectDir get() = File(System.getenv("ACADUS_CROSSIDE_PROJECT") ?: error("ACADUS_CROSSIDE_PROJECT is not set"))
    private val base get() = File(project.basePath!!)
    private val pretty = Json { prettyPrint = true }

    private val graph get() = project.service<ProvenanceGraphService>()
    private val staleness get() = project.service<StalenessDetector>()

    fun testCrossIde() {
        when (mode) {
            null, "" -> println("ACADUS_CROSSIDE_MODE is not set; skipping")
            "prepare" -> prepare()
            "check" -> check()
            else -> fail("Unknown ACADUS_CROSSIDE_MODE: $mode")
        }
    }

    // region setup

    private fun python(): String {
        System.getenv("ACADUS_CROSSIDE_PYTHON")?.takeIf { it.isNotBlank() }?.let { return it }
        val out = ProcessBuilder("python3", "-c", "import sys; print(sys.executable)").redirectErrorStream(true).start()
        val text = out.inputStream.bufferedReader().readText().trim()
        out.waitFor()
        return text
    }

    private fun configureProject(python: String) {
        AcadusRunnerSettings.getInstance(project).state.runner = RunnerKind.BUILT_IN
        // The project SDK is what PyCharm gives a producer that declares no interpreter. The Python plugin's SDK type
        // is not registered in the headless test platform, and the plugin reads only the SDK's home path.
        com.intellij.openapi.vfs.newvfs.impl.VfsRootAccess.allowRootAccess(
            testRootDisposable, File(python).parentFile.path, File(python).canonicalFile.parentFile.path
        )
        val table = ProjectJdkTable.getInstance()
        val sdk = table.createSdk("acadus-crosside-python", UnknownSdkType.getInstance("Python SDK"))
        WriteAction.runAndWait<Throwable> {
            sdk.sdkModificator.also { it.homePath = python; it.commitChanges() }
            table.addJdk(sdk, testRootDisposable)
            ProjectRootManager.getInstance(project).projectSdk = sdk
        }
        // ExecutionService is an open light service, which the test platform refuses to instantiate itself; an
        // unmodified subclass runs the plugin's own code.
        project.replaceService(ExecutionService::class.java, object : ExecutionService(project) {}, testRootDisposable)
        project.replaceService(AiRewriteService::class.java, object : AiRewriteService(project) {
            override fun proposeRewrite(sentence: String, oldValue: String, newValue: String, isLaTeX: Boolean, paragraph: String?, valueContext: String?) = sentence
        }, testRootDisposable)
        project.replaceService(VcsProvenanceService::class.java, object : VcsProvenanceService(project) {
            override fun currentCommit(): String? = git("rev-parse", "--short=7", "HEAD").takeIf { it.isNotBlank() }
            override fun isDirty(): Boolean = git("status", "--porcelain", "--untracked-files=no").isNotBlank()
        }, testRootDisposable)
    }

    private fun git(vararg args: String, dir: File = base): String {
        val p = ProcessBuilder(listOf("git") + args).directory(dir).redirectErrorStream(true).also {
            it.environment().putAll(mapOf("GIT_AUTHOR_NAME" to "crosside", "GIT_AUTHOR_EMAIL" to "c@x", "GIT_COMMITTER_NAME" to "crosside", "GIT_COMMITTER_EMAIL" to "c@x"))
        }.start()
        val out = p.inputStream.bufferedReader().readText()
        p.waitFor()
        return out.trim()
    }

    private fun copyTree(from: File, to: File, skip: (File) -> Boolean = { false }) {
        from.walkTopDown().onEnter { !skip(it) }.forEach { src ->
            if (skip(src)) return@forEach
            val dst = File(to, src.relativeTo(from).path)
            if (src.isDirectory) dst.mkdirs() else {
                dst.parentFile.mkdirs()
                Files.copy(src.toPath(), dst.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.COPY_ATTRIBUTES)
            }
        }
    }

    private fun refreshVfs() {
        val vf = LocalFileSystem.getInstance().refreshAndFindFileByIoFile(base)!!
        VfsUtil.markDirtyAndRefresh(false, true, true, vf)
    }

    // endregion

    private fun prepare() {
        val example = File(System.getenv("ACADUS_CROSSIDE_EXAMPLE") ?: error("ACADUS_CROSSIDE_EXAMPLE is not set"))
        val python = python()
        copyTree(example, base) { it.name == ".idea" || it.name == ".git" }
        // A fresh checkout has no caches or records; the copy must not carry any either.
        listOf(".acadus/graph.json", ".acadus/runs", ".acadus/latex-state.json").forEach { File(base, it).deleteRecursively() }
        git("init", "-q", "-b", "main")
        git("add", "-A")
        git("commit", "-q", "-m", "example project")
        refreshVfs()
        configureProject(python)

        graph.rebuild()
        val producerIds = graph.graph().producers.map { it.id }
        assertTrue("manifest problems: ${graph.problems}", graph.problems.isEmpty())
        assertTrue("no producers", producerIds.isNotEmpty())
        val results = graph.topologicalOrder(producerIds.toSet()).map { id ->
            id to project.service<PropagationService>().regenerateProducer(id, EmptyProgressIndicator())
        }
        results.forEach { (id, r) -> assertEquals("producer $id: ${r.executed.stderr}", 0, r.executed.exitCode) }

        staleness.recomputeAll()
        val stale = staleness.allStale()
        assertEquals("stale right after regeneration: $stale", emptyList<Any>(), stale)

        overleafPush()
        saveSettings()
        refreshVfs()

        val outDir = projectDir
        outDir.deleteRecursively()
        copyTree(base, outDir) { it.name == "__pycache__" || it.extension == "ipr" || it.extension == "iws" }
        writeReport(File(outDir.parentFile, "kotlin-prepare-report.json"), python)
    }

    /** An Overleaf push to a local bare repository: leaves `.acadus/overleaf-shadow/` and the synced commit. */
    private fun overleafPush() {
        // Next to the project, so the TypeScript side finds it through the URL in `.idea/acadus.xml`.
        val remote = File(projectDir.parentFile, "overleaf").also { it.deleteRecursively(); it.mkdirs() }
        val bare = File(remote, "remote.git")
        git("init", "-q", "--bare", "-b", "main", bare.path, dir = remote)
        // The remote starts with the manuscript's main.tex, as an Overleaf project that already has a paper.
        val seed = File(remote, "seed").also { it.mkdirs() }
        File(seed, "paper").mkdirs()
        Files.copy(File(base, "paper/main.tex").toPath(), File(seed, "paper/main.tex").toPath())
        git("init", "-q", "-b", "main", dir = seed)
        git("add", "-A", dir = seed)
        git("commit", "-q", "-m", "seed", dir = seed)
        git("push", "-q", bare.path, "HEAD:main", dir = seed)
        val ps = AcadusProjectSettings.getInstance(project).state
        ps.overleafRemoteUrl = bare.path
        val result = OverleafSyncAdapter(project).push(EmptyProgressIndicator())
        assertTrue("overleaf push: ${result.error}", result.success)
        assertTrue("no synced commit recorded", ps.overleafLastSyncedCommit.isNotBlank())
        println("CROSSIDE overleaf: remote=${bare.path} lastSynced=${ps.overleafLastSyncedCommit} changed=${result.changedFiles}")
    }

    /**
     * Writes the project settings the way a directory-based PyCharm project stores them. The test platform's
     * project is `.ipr`-based, so the plugin's own save would put them in the `.ipr` file; this serializes the
     * same state objects with the platform's serializer (defaults left out) into `.idea/acadus.xml` and
     * `.idea/acadus-runner.xml`.
     */
    private fun saveSettings() {
        val ps = AcadusProjectSettings.getInstance(project).state
        ps.manuscriptRoot = "paper/"
        ps.latexRootDocument = "paper/main.tex"
        ps.paperTemplate = "icml"
        ps.zoteroBibPath = "paper/references.bib"
        AcadusRunnerSettings.getInstance(project).state.runner = RunnerKind.BUILT_IN
        writeIdeaFile("acadus.xml", "AcadusProjectSettings", ps)
        writeIdeaFile("acadus-runner.xml", "AcadusRunnerSettings", AcadusRunnerSettings.getInstance(project).state)
        println("CROSSIDE idea files: " + File(base, ".idea").list()?.sorted())
    }

    private fun writeIdeaFile(name: String, component: String, state: Any) {
        val serialized = XmlSerializer.serialize(state, SkipDefaultsSerializationFilter())
        val comp = Element("component").setAttribute("name", component)
        serialized.content.toList().forEach { comp.addContent(it.clone()) }
        val root = Element("project").setAttribute("version", "4").addContent(comp)
        File(base, ".idea").mkdirs()
        File(base, ".idea/$name").writeText(JDOMUtil.write(root) + "\n")
    }

    private fun check() {
        val python = python()
        copyTree(projectDir, base) { it.name == ".idea" || it.name == "__pycache__" }
        val graphBefore = File(base, ".acadus/graph.json").takeIf { it.isFile }?.readBytes()
        refreshVfs()
        configureProject(python)

        // The plugin reads the TypeScript-written graph.json on its first rebuild.
        graph.rebuild()
        val problems = graph.problems.map { it.message }
        staleness.recomputeAll()
        val stale = staleness.allStale()
        val graphAfter = File(base, ".acadus/graph.json").readBytes()
        writeReport(File(projectDir.parentFile, "kotlin-check-report.json"), python) { extra ->
            extra.put("graphJsonBefore", graphBefore?.toString(Charsets.UTF_8)?.let { JsonPrimitive(it) } ?: JsonNull)
            extra.put("graphJsonRewrittenByPlugin", JsonPrimitive(graphBefore == null || !graphBefore.contentEquals(graphAfter)))
            extra.put("graphJsonAfter", JsonPrimitive(graphAfter.toString(Charsets.UTF_8)))
            extra.put("graphProblems", JsonArray(problems.map { JsonPrimitive(it) }))
        }
        assertEquals("graph problems: $problems", emptyList<String>(), problems)
        assertEquals("stale: $stale", emptyList<Any>(), stale)
    }

    private fun writeReport(target: File, python: String, extra: ((MutableMap<String, JsonElement>) -> Unit)? = null) {
        val fingerprints = FingerprintService(project)
        val g = graph.graph()
        val artifacts = g.producers.flatMap { p -> p.artifacts.map { p to it } }
        val runsDir = File(base, ".acadus/runs")
        val extraMap = mutableMapOf<String, JsonElement>()
        extra?.invoke(extraMap)
        val report = buildJsonObject {
            put("mode", mode)
            put("interpreter", python)
            put("producers", buildJsonArray {
                for (p in g.producers) add(buildJsonObject {
                    put("id", p.id)
                    val env = fingerprints.environmentIdentityFor(p)
                    put("environmentIdentity", env.identity)
                    put("inputsHashNow", fingerprints.inputsHash(p))
                    val fp = g.fingerprints[p.id]
                    put("recordedInputsHash", fp?.inputsHash)
                    put("fingerprintVersion", fp?.fingerprintVersion)
                    put("producedAtCommit", fp?.producedAtCommit)
                })
            })
            put("artifacts", buildJsonArray {
                for ((p, a) in artifacts) add(buildJsonObject {
                    put("id", a.id)
                    put("producer", p.id)
                    put("kind", a.kind.name.lowercase())
                    put("staleReason", staleness.statusFor(a.id, fresh = true).reason.name)
                    put("outputHash", fingerprints.outputHash(a))
                    put("recordedOutputHash", g.fingerprints[p.id]?.outputsHash?.get(a.id))
                    if (a.kind == ArtifactKind.VALUE) put("formattedValue", fingerprints.extractFormattedValue(a))
                })
            })
            put("bindings", buildJsonArray {
                for (b in g.bindings) add(buildJsonObject {
                    put("artifactId", b.artifactId); put("path", b.manuscriptPath); put("kind", b.kind.name.lowercase()); put("renderedText", b.renderedText)
                })
            })
            put("runs", buildJsonArray {
                for (f in (runsDir.listFiles { x -> x.name.endsWith(".json") } ?: emptyArray()).sortedBy { it.name }) add(buildJsonObject {
                    put("file", f.name)
                    val text = f.readText()
                    val record = runCatching { RunRecords.parse(text, f.nameWithoutExtension) }
                    put("readable", record.isSuccess)
                    record.getOrNull()?.let {
                        put("producerId", it.producerId); put("state", it.state); put("runner", it.runner); put("fingerprintVersion", it.fingerprintVersion)
                        put("reencodesIdentically", RunRecords.encode(it) == text)
                        put("unknownKeys", JsonArray(it.extra.keys.sorted().map { k -> JsonPrimitive(k) }))
                    }
                    record.exceptionOrNull()?.let { put("error", it.message) }
                })
            })
            put("valuesFile", File(base, AcadusProjectSettings.getInstance(project).generatedValuesPath()).takeIf { it.isFile }?.readText())
            for ((k, v) in extraMap) put(k, v)
        }
        target.parentFile.mkdirs()
        target.writeText(pretty.encodeToString(JsonElement.serializer(), report))
        println("CROSSIDE report: $target")
    }
}
