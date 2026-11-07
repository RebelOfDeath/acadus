package com.jetbrains.acadus.engine

import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.LocalFileSystem
import com.jetbrains.acadus.model.*
import com.jetbrains.acadus.engine.latex.LaTeXBindingParser
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption

@Service(Service.Level.PROJECT)
class ProvenanceGraphService(private val project: Project) {

    private val json = Json { prettyPrint = true; ignoreUnknownKeys = true }
    @Volatile
    private var currentGraph: ProvenanceGraph = ProvenanceGraph(emptyList(), emptyList(), emptyMap())

    /**
     * Keyed by (interpreter, script), the only producer fields [computeEnvSignature] reads; cached
     * once per rebuild — stable for all fingerprints in this generation (S1).
     */
    @Volatile
    private var envSignatures: Map<Pair<String, String>, String> = emptyMap()

    /**
     * The one signature every fingerprint recorded before signatures became per producer: always
     * the project SDK, plus the LaTeX engine setting. [StalenessDetector] still accepts it for
     * fingerprint version 1, so an upgrade doesn't mark every artifact stale at once; each
     * producer moves to a version 2 fingerprint the next time it runs.
     */
    @Volatile
    var legacyEnvSignature: String = "env:pending"
        private set

    /**
     * Problems found by the last [rebuild]: manifest and run-record parse errors, unreadable
     * manuscript files, dependency cycles, and an unreadable `graph.json`. Each new problem is
     * also shown once as a notification.
     */
    @Volatile
    var problems: List<ManifestProblem> = emptyList()
        private set
    private var notifiedProblems: Set<ManifestProblem> = emptySet()

    companion object {
        // D7: python --version output keyed by interpreter path so the probe runs once per unique interpreter.
        private val interpreterVersionCache = java.util.concurrent.ConcurrentHashMap<String, String>()
    }

    fun graph(): ProvenanceGraph = currentGraph

    /**
     * [block] in a read action. Off the UI thread it is a non-blocking one, which a pending write
     * action cancels and restarts, so a rebuild never holds up typing; [block] has no side
     * effects to repeat. On the UI thread, or inside a read action already, it runs as is.
     */
    private fun <T> readCancellably(block: () -> T): T {
        val app = com.intellij.openapi.application.ApplicationManager.getApplication()
        if (app.isDispatchThread || app.isReadAccessAllowed) return ReadAction.compute<T, Throwable>(block)
        return ReadAction.nonBlocking<T> { block() }.executeSynchronously()
    }

    fun bindingParsers(): List<BindingParser> = buildList {
        val latexParser = LaTeXBindingParser.createIfAvailable(project)
        if (latexParser != null) add(latexParser)
    }

    fun rebuild(): ProvenanceGraph {
        legacyEnvSignature = computeLegacyEnvSignature()

        // D8: all VFS reads must happen inside a read action.
        val (manifestResult, allBindings, allProblems) = readCancellably {
            val manifestParser = ArtifactManifestParser(project)
            val mResult = manifestParser.parse()
            val bindings = mutableListOf<Binding>()
            val problems = mutableListOf<BindingProblem>()
            for (parser in bindingParsers()) {
                val result = parser.parseAll()
                bindings.addAll(result.bindings)
                problems.addAll(result.problems)
            }
            Triple(mResult, bindings.toList(), problems.toList())
        }

        envSignatures = manifestResult.producers.associate { (it.interpreter to it.script) to computeEnvSignature(it) }

        val cacheProblems = mutableListOf<ManifestProblem>()
        val fingerprints = loadFingerprints(cacheProblems)

        currentGraph = ProvenanceGraph(
            producers = manifestResult.producers,
            bindings = allBindings,
            fingerprints = fingerprints
        )

        saveCache(currentGraph)
        publishProblems(
            manifestResult.problems +
                allProblems.map { ManifestProblem(it.message, it.file) } +
                dependencyCycles().map { cycle ->
                    ManifestProblem(
                        "Producers ${cycle.joinToString(", ")} depend on each other's outputs in a cycle, " +
                            "so Regenerate All Stale runs them in manifest order."
                    )
                } +
                cacheProblems
        )
        return currentGraph
    }

    @Synchronized
    private fun publishProblems(found: List<ManifestProblem>) {
        problems = found
        val fresh = found.filter { it !in notifiedProblems }
        notifiedProblems = found.toSet()
        if (fresh.isNotEmpty() && !project.isDisposed) {
            com.jetbrains.acadus.ui.AcadusNotifications.notifyGraphProblems(project, found)
        }
    }

    fun producerForArtifact(artifactId: String): Producer? {
        return currentGraph.producers.firstOrNull { producer ->
            producer.artifacts.any { it.id == artifactId }
        }
    }

    fun artifactDecl(artifactId: String): ArtifactDecl? {
        for (producer in currentGraph.producers) {
            val artifact = producer.artifacts.firstOrNull { it.id == artifactId }
            if (artifact != null) return artifact
        }
        return null
    }

    fun bindingsForArtifact(artifactId: String): List<Binding> {
        return currentGraph.bindings.filter { it.artifactId == artifactId }
    }

    fun dependentsOf(changedPath: String): Set<String> {
        return currentGraph.producers
            .filter { producer ->
                changedPath in producer.inputs || changedPath == producer.script ||
                    producer.inputs.any { inp ->
                        inp.any { c -> c == '*' || c == '?' || c == '[' } &&
                            runCatching {
                                val rel = java.nio.file.Paths.get(changedPath)
                                java.nio.file.FileSystems.getDefault().getPathMatcher("glob:$inp").matches(rel)
                            }.getOrDefault(false)
                    }
            }
            .map { it.id }
            .toSet()
    }

    /**
     * The producers whose status a change to [changedPath] can alter: those that read it
     * ([dependentsOf]) and the one whose artifact it is (an output deleted or changed outside a run).
     */
    fun affectedBy(changedPath: String): Set<String> =
        dependentsOf(changedPath) + currentGraph.producers.filter { p -> p.artifacts.any { it.path == changedPath } }.map { it.id }

    /** P1: Returns adjacency map producerId → set of downstream producer ids. */
    fun producerDag(): Map<String, Set<String>> {
        val artifactToProducer = mutableMapOf<String, String>()
        for (p in currentGraph.producers) {
            for (a in p.artifacts) artifactToProducer[a.path] = p.id
        }
        val dag = mutableMapOf<String, MutableSet<String>>()
        for (p in currentGraph.producers) {
            dag.getOrPut(p.id) { mutableSetOf() }
            for (input in p.inputs) {
                val upstream = artifactToProducer[input]
                if (upstream != null && upstream != p.id) {
                    dag.getOrPut(upstream) { mutableSetOf() }.add(p.id)
                }
            }
        }
        return dag
    }

    /**
     * P1: Topological sort of [ids] plus all their transitive downstream dependencies.
     * Nodes on a cycle fall back to declaration order; [rebuild] reports the cycle in [problems].
     */
    fun topologicalOrder(ids: Set<String>): List<String> {
        val dag = producerDag()
        // Expand to all reachable downstream nodes.
        val expanded = mutableSetOf<String>()
        val queue = ArrayDeque(ids.toList())
        while (queue.isNotEmpty()) {
            val id = queue.removeFirst()
            if (expanded.add(id)) {
                dag[id]?.forEach { queue.add(it) }
            }
        }

        // Kahn's algorithm over the expanded set.
        val inDegree = expanded.associateWithTo(mutableMapOf()) { 0 }
        for (id in expanded) {
            for (downstream in dag[id] ?: emptySet()) {
                if (downstream in expanded) inDegree[downstream] = (inDegree[downstream] ?: 0) + 1
            }
        }
        val ready = ArrayDeque(inDegree.filter { it.value == 0 }.keys.sorted())
        val result = mutableListOf<String>()
        while (ready.isNotEmpty()) {
            val id = ready.removeFirst()
            result.add(id)
            for (downstream in dag[id] ?: emptySet()) {
                if (downstream !in expanded) continue
                inDegree[downstream] = (inDegree[downstream] ?: 1) - 1
                if (inDegree[downstream] == 0) ready.add(downstream)
            }
        }
        // If cycle: append remaining nodes in declaration order.
        val remaining = expanded - result.toSet()
        if (remaining.isNotEmpty()) {
            val declOrder = currentGraph.producers.map { it.id }
            result.addAll(remaining.sortedBy { declOrder.indexOf(it) })
        }
        return result
    }

    /** Groups of producers that (transitively) consume each other's outputs, in declaration order. */
    internal fun dependencyCycles(): List<List<String>> {
        val dag = producerDag()
        val reach = dag.keys.associateWith { start ->
            val seen = mutableSetOf<String>()
            val queue = ArrayDeque(dag[start].orEmpty())
            while (queue.isNotEmpty()) {
                val id = queue.removeFirst()
                if (seen.add(id)) queue.addAll(dag[id].orEmpty())
            }
            seen
        }
        val declOrder = currentGraph.producers.map { it.id }
        val onCycle = dag.keys.filter { it in reach.getValue(it) }.sortedBy { declOrder.indexOf(it) }
        val grouped = mutableSetOf<String>()
        return onCycle.mapNotNull { id ->
            if (id in grouped) return@mapNotNull null
            onCycle.filter { it == id || (it in reach.getValue(id) && id in reach.getValue(it)) }
                .also { grouped.addAll(it) }
        }
    }

    fun updateFingerprint(producerId: String, fingerprint: Fingerprint) {
        val newFingerprints = currentGraph.fingerprints.toMutableMap()
        newFingerprints[producerId] = fingerprint
        currentGraph = currentGraph.copy(fingerprints = newFingerprints)
        saveCache(currentGraph)
        // Invalidate stale snapshot entries so statusFor falls back to live for these artifacts.
        project.service<StalenessDetector>().invalidateSnapshotForProducer(producerId)
    }

    /** The environment half of [producer]'s fingerprint version 1 inputs hash: see [computeEnvSignature]. */
    fun envSignatureFor(producer: Producer): String =
        envSignatures[producer.interpreter to producer.script] ?: computeEnvSignature(producer)

    /**
     * The interpreter [producer] actually runs under and its version (D7/S1): switching it marks
     * that producer's artifacts stale. Nothing a script can't observe belongs here; the LaTeX
     * engine setting used to, which marked every artifact stale whenever it changed.
     */
    private fun computeEnvSignature(producer: Producer): String {
        val interpreterPath = try {
            project.service<com.jetbrains.acadus.adapters.ExecutionService>().configuredInterpreter(producer)
                ?: "python:path-unknown"
        } catch (_: Exception) {
            "python:error"
        }
        return "interpreter:$interpreterPath;version:${interpreterVersion(interpreterPath)}"
    }

    /**
     * The version of the interpreter at [interpreterPath] (`3.12.4` for `Python 3.12.4`), or null
     * when none is known or its version cannot be read. The probe runs once per interpreter.
     */
    fun pythonVersion(interpreterPath: String?): String? {
        if (interpreterPath.isNullOrBlank()) return null
        val raw = interpreterVersion(interpreterPath)
        if (raw == "unknown" || raw == "unavailable") return null
        return raw.lineSequence().firstOrNull()?.removePrefix("Python")?.trim()?.takeIf { it.isNotEmpty() }
    }

    private fun computeLegacyEnvSignature(): String {
        val interpreterPath = try {
            val sdk = com.intellij.openapi.roots.ProjectRootManager.getInstance(project).projectSdk
            sdk?.homePath ?: "python:path-unknown"
        } catch (_: Exception) {
            "python:error"
        }
        val latexEngine = try {
            com.jetbrains.acadus.settings.AcadusSettings.getInstance().state.latexEngine.name.lowercase()
        } catch (_: Exception) {
            "latex:unknown"
        }
        return "interpreter:$interpreterPath;version:${interpreterVersion(interpreterPath)};latex-engine:$latexEngine"
    }

    // D7: Interpreter version — probed once per unique path and cached for the lifetime of the IDE process.
    private fun interpreterVersion(interpreterPath: String): String {
        if (interpreterPath.startsWith("python:")) return "unknown"
        return interpreterVersionCache.getOrPut(interpreterPath) {
            try {
                val proc = ProcessBuilder(interpreterPath, "--version")
                    .redirectErrorStream(true)
                    .start()
                val out = proc.inputStream.bufferedReader().readText().trim()
                proc.waitFor()
                if (out.isNotBlank()) out else "unknown"
            } catch (_: Exception) {
                "unavailable"
            }
        }
    }

    /**
     * Reads the fingerprints back from `graph.json` (producers and bindings are recomputed on every
     * rebuild anyway). Entries are decoded one at a time, so a single bad or outdated entry doesn't
     * cost the rest. When anything is unreadable, the file is copied to `graph.json.corrupt` before
     * the next save overwrites it, fingerprints this session already holds fill the gaps, and a
     * problem is added to [problems]: returning an empty map here used to wipe every fingerprint.
     */
    private fun loadFingerprints(problems: MutableList<ManifestProblem>): Map<String, Fingerprint> {
        val basePath = project.basePath ?: return emptyMap()
        val cacheFile = File(basePath, ".acadus/graph.json")
        if (!cacheFile.exists()) return emptyMap()

        val loaded = mutableMapOf<String, Fingerprint>()
        val failure: String? = try {
            val entries = json.parseToJsonElement(cacheFile.readText()).jsonObject["fingerprints"] as? JsonObject
            if (entries == null) "it has no fingerprints object" else {
                var unreadable = 0
                for ((id, element) in entries) {
                    runCatching { json.decodeFromJsonElement<Fingerprint>(element) }
                        .onSuccess { loaded[id] = it }
                        .onFailure { unreadable++ }
                }
                if (unreadable > 0) "$unreadable fingerprint entr${if (unreadable == 1) "y is" else "ies are"} unreadable" else null
            }
        } catch (e: Exception) {
            "it is not valid JSON (${e.message})"
        }
        if (failure == null) return loaded

        val backup = File(cacheFile.parentFile, "graph.json.corrupt")
        runCatching { Files.copy(cacheFile.toPath(), backup.toPath(), StandardCopyOption.REPLACE_EXISTING) }
        problems.add(
            ManifestProblem(
                ".acadus/graph.json could not be fully read because $failure. A copy was saved as " +
                    ".acadus/graph.json.corrupt. Artifacts whose fingerprints were lost show as never " +
                    "produced until they are regenerated.",
                cacheFile.path
            )
        )
        return currentGraph.fingerprints + loaded
    }

    fun saveCache(graph: ProvenanceGraph) {
        val basePath = project.basePath ?: return
        val acadusDir = File(basePath, ".acadus")
        if (!acadusDir.exists()) acadusDir.mkdirs()

        val tmpFile = File(acadusDir, "graph.json.tmp")
        val targetFile = File(acadusDir, "graph.json")

        try {
            tmpFile.writeText(json.encodeToString(graph))
            // File.renameTo returns false on Windows when the target exists, which left graph.json
            // frozen at its first version there.
            Files.move(tmpFile.toPath(), targetFile.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
        } catch (_: Exception) {
            tmpFile.delete()
        }

        LocalFileSystem.getInstance().refreshAndFindFileByIoFile(targetFile)
    }
}
