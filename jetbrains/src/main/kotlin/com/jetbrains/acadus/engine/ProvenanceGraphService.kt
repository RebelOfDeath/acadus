package com.jetbrains.acadus.engine

import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.LocalFileSystem
import com.jetbrains.acadus.model.*
import com.jetbrains.acadus.engine.latex.LaTeXBindingParser
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File

@Service(Service.Level.PROJECT)
class ProvenanceGraphService(private val project: Project) {

    private val json = Json { prettyPrint = true; ignoreUnknownKeys = true }
    @Volatile
    private var currentGraph: ProvenanceGraph = ProvenanceGraph(emptyList(), emptyList(), emptyMap())

    /** Cached once per rebuild — stable for all fingerprints in this generation. */
    @Volatile
    var cachedEnvSignature: String = "env:pending"
        private set

    fun graph(): ProvenanceGraph = currentGraph

    fun bindingParsers(): List<BindingParser> = buildList {
        add(ManuscriptBindingParser(project))
        val latexParser = LaTeXBindingParser.createIfAvailable(project)
        if (latexParser != null) add(latexParser)
    }

    fun rebuild(): ProvenanceGraph {
        // Compute and cache the environment signature once per rebuild so all fingerprints
        // in this generation use a stable, identical value (S1).
        cachedEnvSignature = computeEnvSignature()

        val manifestParser = ArtifactManifestParser(project)

        val manifestResult = manifestParser.parse()

        val allBindings = mutableListOf<Binding>()
        val allProblems = mutableListOf<BindingProblem>()
        for (parser in bindingParsers()) {
            val result = parser.parseAll()
            allBindings.addAll(result.bindings)
            allProblems.addAll(result.problems)
        }

        val cachedGraph = loadCache()
        val fingerprints = cachedGraph?.fingerprints ?: emptyMap()

        currentGraph = ProvenanceGraph(
            producers = manifestResult.producers,
            bindings = allBindings,
            fingerprints = fingerprints
        )

        saveCache(currentGraph)
        return currentGraph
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
     * Cycles are detected and reported as a ManifestProblem; affected nodes fall back to declaration order.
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

    fun updateFingerprint(producerId: String, fingerprint: Fingerprint) {
        val newFingerprints = currentGraph.fingerprints.toMutableMap()
        newFingerprints[producerId] = fingerprint
        currentGraph = currentGraph.copy(fingerprints = newFingerprints)
        saveCache(currentGraph)
    }

    private fun computeEnvSignature(): String {
        // Interpreter path component (D7/S1): switching interpreters marks everything stale — correct provenance.
        // pip-freeze is intentionally excluded for MVP performance; rely on run-record env_signature instead.
        val interpreterPath = try {
            val sdk = com.intellij.openapi.roots.ProjectRootManager.getInstance(project).projectSdk
            sdk?.homePath ?: "python:path-unknown"
        } catch (_: Exception) {
            "python:error"
        }

        // LaTeX engine setting (not a subprocess probe — those are non-deterministic across threads).
        // Using only the configured engine name keeps this stable per rebuild.
        val latexEngine = try {
            com.jetbrains.acadus.settings.AcadusSettings.getInstance().state.latexEngine.name.lowercase()
        } catch (_: Exception) {
            "latex:unknown"
        }

        return "interpreter:$interpreterPath;latex-engine:$latexEngine"
    }

    fun loadCache(): ProvenanceGraph? {
        val basePath = project.basePath ?: return null
        val cacheFile = File(basePath, ".acadus/graph.json")
        if (!cacheFile.exists()) return null

        return try {
            json.decodeFromString<ProvenanceGraph>(cacheFile.readText())
        } catch (_: Exception) {
            null
        }
    }

    fun saveCache(graph: ProvenanceGraph) {
        val basePath = project.basePath ?: return
        val acadusDir = File(basePath, ".acadus")
        if (!acadusDir.exists()) acadusDir.mkdirs()

        val tmpFile = File(acadusDir, "graph.json.tmp")
        val targetFile = File(acadusDir, "graph.json")

        try {
            tmpFile.writeText(json.encodeToString(graph))
            tmpFile.renameTo(targetFile)
        } catch (_: Exception) {
            tmpFile.delete()
        }

        LocalFileSystem.getInstance().refreshAndFindFileByIoFile(targetFile)
    }
}
