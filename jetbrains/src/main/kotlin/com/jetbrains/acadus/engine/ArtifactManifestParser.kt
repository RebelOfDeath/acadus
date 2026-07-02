package com.jetbrains.acadus.engine

import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.jetbrains.acadus.model.*
import kotlinx.serialization.json.Json
import org.yaml.snakeyaml.Yaml

class ArtifactManifestParser(private val project: Project) {

    private val json = Json { ignoreUnknownKeys = true }

    fun parse(): ManifestParseResult {
        val manifestResult = parseManifestFile()
        val runResult = parseRunRecords()
        return merge(manifestResult, runResult)
    }

    fun parseManifestFile(): ManifestParseResult {
        val baseDir = project.guessProjectDir() ?: return ManifestParseResult(emptyList(), emptyList())
        val manifestFile = baseDir.findFileByRelativePath(".acadus/manifest.yaml")
            ?: return ManifestParseResult(emptyList(), emptyList())

        return try {
            val content = String(manifestFile.contentsToByteArray(), Charsets.UTF_8)
            parseYamlContent(content, manifestFile.path)
        } catch (e: Exception) {
            ManifestParseResult(
                emptyList(),
                listOf(ManifestProblem("Failed to read manifest: ${e.message}", manifestFile.path))
            )
        }
    }

    fun parseRunRecords(): ManifestParseResult {
        val baseDir = project.guessProjectDir() ?: return ManifestParseResult(emptyList(), emptyList())
        val runsDir = baseDir.findFileByRelativePath(".acadus/runs")
            ?: return ManifestParseResult(emptyList(), emptyList())

        val problems = mutableListOf<ManifestProblem>()
        val recordsByProducer = mutableMapOf<String, RunRecord>()

        for (child in runsDir.children) {
            if (!child.name.endsWith(".json") || child.isDirectory) continue
            try {
                val content = String(child.contentsToByteArray(), Charsets.UTF_8)
                val record = json.decodeFromString<RunRecord>(content)
                if (record.exitCode == 0) {
                    val existing = recordsByProducer[record.producerId]
                    if (existing == null || (record.timestamp ?: "") > (existing.timestamp ?: "")) {
                        recordsByProducer[record.producerId] = record
                    }
                }
            } catch (e: Exception) {
                problems.add(ManifestProblem("Failed to parse run record: ${e.message}", child.path))
            }
        }

        val producers = recordsByProducer.values.map { record ->
            Producer(
                id = record.producerId,
                script = record.script ?: "",
                inputs = record.inputs,
                artifacts = record.artifacts
            )
        }

        return ManifestParseResult(producers, problems)
    }

    internal fun parseYamlContent(content: String, sourcePath: String): ManifestParseResult {
        val problems = mutableListOf<ManifestProblem>()
        val yaml = Yaml()
        val doc = yaml.load<Map<String, Any>>(content) ?: return ManifestParseResult(emptyList(), problems)

        val version = doc["version"]
        if (version != 1 && version != 1.0) {
            problems.add(ManifestProblem("Unsupported manifest version: $version", sourcePath))
        }

        val producersList = doc["producers"] as? List<*> ?: return ManifestParseResult(emptyList(), problems)
        val producers = mutableListOf<Producer>()

        for ((index, entry) in producersList.withIndex()) {
            val map = entry as? Map<*, *>
            if (map == null) {
                problems.add(ManifestProblem("Producer at index $index is not a map", sourcePath))
                continue
            }

            val id = map["id"] as? String
            if (id == null) {
                problems.add(ManifestProblem("Producer at index $index missing 'id'", sourcePath))
                continue
            }

            val script = map["script"] as? String
            if (script == null) {
                problems.add(ManifestProblem("Producer '$id' missing 'script'", sourcePath))
                continue
            }

            val interpreter = (map["interpreter"] as? String) ?: "project"
            val inputs = parseStringList(map["inputs"])
            val artifacts = parseArtifacts(map["artifacts"], id, sourcePath, problems)
            val args = parseStringList(map["args"])
            @Suppress("UNCHECKED_CAST")
            val env = (map["env"] as? Map<*, *>)
                ?.entries
                ?.associate { (k, v) -> k.toString() to v.toString() }
                ?: emptyMap()
            val cwd = map["cwd"] as? String

            producers.add(Producer(id, script, interpreter, inputs, artifacts, args, env, cwd))
        }

        return ManifestParseResult(producers, problems)
    }

    private fun parseArtifacts(
        raw: Any?,
        producerId: String,
        sourcePath: String,
        problems: MutableList<ManifestProblem>
    ): List<ArtifactDecl> {
        val list = raw as? List<*> ?: return emptyList()
        val artifacts = mutableListOf<ArtifactDecl>()

        for (entry in list) {
            val map = entry as? Map<*, *> ?: continue
            val id = map["id"] as? String
            if (id == null) {
                problems.add(ManifestProblem("Artifact in producer '$producerId' missing 'id'", sourcePath))
                continue
            }

            val kindStr = (map["kind"] as? String)?.uppercase()
            val kind = try {
                kindStr?.let { ArtifactKind.valueOf(it) }
            } catch (_: IllegalArgumentException) {
                null
            }
            if (kind == null) {
                problems.add(ManifestProblem("Artifact '$id' has invalid kind: ${map["kind"]}", sourcePath))
                continue
            }

            val path = map["path"] as? String
            if (path == null) {
                problems.add(ManifestProblem("Artifact '$id' missing 'path'", sourcePath))
                continue
            }

            val selector = map["selector"] as? String
            val format = map["format"] as? String

            artifacts.add(ArtifactDecl(id, kind, path, selector, format))
        }

        return artifacts
    }

    private fun parseStringList(raw: Any?): List<String> = when (raw) {
        is List<*> -> raw.filterIsInstance<String>()
        is String -> listOf(raw)
        else -> emptyList()
    }

    /**
     * Merge manifest and run records. Run records override the manifest for the same producer id
     * (most recent successful run takes precedence over static manifest).
     */
    private fun merge(manifest: ManifestParseResult, runs: ManifestParseResult): ManifestParseResult {
        val problems = mutableListOf<ManifestProblem>()
        problems.addAll(manifest.problems)
        problems.addAll(runs.problems)

        val producerMap = linkedMapOf<String, Producer>()
        for (p in manifest.producers) {
            if (producerMap.containsKey(p.id)) {
                problems.add(ManifestProblem("Duplicate producer id: '${p.id}'"))
            }
            producerMap[p.id] = p
        }

        // Run records override manifest for the same producer id
        for (p in runs.producers) {
            producerMap[p.id] = p
        }

        // Check for duplicate artifact ids across all producers
        val seenArtifactIds = mutableSetOf<String>()
        for (p in producerMap.values) {
            for (a in p.artifacts) {
                if (!seenArtifactIds.add(a.id)) {
                    problems.add(ManifestProblem("Duplicate artifact id: '${a.id}'"))
                }
            }
        }

        return ManifestParseResult(producerMap.values.toList(), problems)
    }
}
