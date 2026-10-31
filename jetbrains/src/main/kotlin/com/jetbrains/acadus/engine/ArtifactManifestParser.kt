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
                // An empty file is a run that has started and not finished: it holds its id until the record replaces it.
                if (content.isBlank()) continue
                val record = RunRecords.parse(content, child.nameWithoutExtension)
                // Only a run that finished: a `running` record has no exit code yet, and reads as 0.
                if (record.isFinished) {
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
            val artifacts = parseArtifacts(map["artifacts"], id, sourcePath, problems) +
                parseValuesBlock(map["values"], id, sourcePath, problems)
            val args = parseStringList(map["args"])
            @Suppress("UNCHECKED_CAST")
            val env = (map["env"] as? Map<*, *>)
                ?.entries
                ?.associate { (k, v) -> k.toString() to v.toString() }
                ?: emptyMap()
            val cwd = map["cwd"] as? String
            val tests = parseTests(map["tests"], id, sourcePath, problems)

            producers.add(Producer(id, script, interpreter, inputs, artifacts, args, env, cwd, tests))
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
            val kindStr = (map["kind"] as? String)?.lowercase()

            // P4: multi-value shorthand — expand at parse time into individual VALUE artifacts.
            if (kindStr == "values") {
                artifacts.addAll(parseValuesShorthand(map, producerId, sourcePath, problems))
                continue
            }

            val id = map["id"] as? String
            if (id == null) {
                problems.add(ManifestProblem("Artifact in producer '$producerId' missing 'id'", sourcePath))
                continue
            }

            val kind = try {
                kindStr?.uppercase()?.let { ArtifactKind.valueOf(it) }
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

            artifacts.add(ArtifactDecl(id, kind, path, map["selector"] as? String, map["format"] as? String))
        }

        return artifacts
    }

    /**
     * P4: Expands a `kind: values` block into individual VALUE [ArtifactDecl]s.
     * ```yaml
     * - kind: values
     *   path: results/metrics.json
     *   prefix: m_          # optional
     *   entries:
     *     acc:  {selector: $.accuracy, format: ".2%"}
     *     f1:   {selector: $.f1, format: ".3f"}
     * ```
     */
    @Suppress("UNCHECKED_CAST")
    private fun parseValuesShorthand(
        map: Map<*, *>,
        producerId: String,
        sourcePath: String,
        problems: MutableList<ManifestProblem>
    ): List<ArtifactDecl> {
        val path = map["path"] as? String
        if (path == null) {
            problems.add(ManifestProblem("'values' shorthand in producer '$producerId' missing 'path'", sourcePath))
            return emptyList()
        }
        val prefix = (map["prefix"] as? String) ?: ""
        val entries = map["entries"] as? Map<*, *>
        if (entries == null) {
            problems.add(ManifestProblem("'values' shorthand in producer '$producerId' missing 'entries'", sourcePath))
            return emptyList()
        }
        return entries.entries.mapNotNull { (k, v) ->
            val key = k?.toString() ?: return@mapNotNull null
            val entryMap = v as? Map<*, *> ?: return@mapNotNull null
            ArtifactDecl(
                id = "$prefix$key",
                kind = ArtifactKind.VALUE,
                path = path,
                selector = entryMap["selector"] as? String,
                format = entryMap["format"] as? String
            )
        }
    }

    /**
     * Parses the documented `values` shorthand (docs/manifest.md), a producer-level
     * sibling of `artifacts` for producers that write a single values file:
     * ```yaml
     * values:
     *   path: out/metrics.json
     *   artifacts:
     *     - id: f1
     *       selector: "json:.f1"
     *       format: "%.3f"
     * ```
     */
    private fun parseValuesBlock(
        raw: Any?,
        producerId: String,
        sourcePath: String,
        problems: MutableList<ManifestProblem>
    ): List<ArtifactDecl> {
        val map = raw as? Map<*, *> ?: return emptyList()
        val path = map["path"] as? String
        if (path == null) {
            problems.add(ManifestProblem("'values' block in producer '$producerId' missing 'path'", sourcePath))
            return emptyList()
        }
        val entries = map["artifacts"] as? List<*> ?: return emptyList()

        return entries.mapNotNull { entry ->
            val entryMap = entry as? Map<*, *> ?: return@mapNotNull null
            val entryId = entryMap["id"] as? String
            if (entryId == null) {
                problems.add(ManifestProblem("Artifact in 'values' block of producer '$producerId' missing 'id'", sourcePath))
                return@mapNotNull null
            }
            ArtifactDecl(
                id = entryId,
                kind = ArtifactKind.VALUE,
                path = path,
                selector = entryMap["selector"] as? String,
                format = entryMap["format"] as? String
            )
        }
    }

    /**
     * Parses a producer's optional `tests` list (docs/manifest.md): the idea versions its runs
     * test. A malformed entry is reported and skipped, so one typo does not hide the producer.
     * ```yaml
     * tests:
     *   - idea: idea-trust-calibration-probe-k3x5q2
     *     version: 2
     *     kb: kb-01jb3k9x4q8m2r7t5v6w0y1z2a   # optional
     * ```
     */
    private fun parseTests(
        raw: Any?,
        producerId: String,
        sourcePath: String,
        problems: MutableList<ManifestProblem>
    ): List<ProducerTest> {
        if (raw == null) return emptyList()
        val list = raw as? List<*>
        if (list == null) {
            problems.add(ManifestProblem("'tests' in producer '$producerId' must be a list", sourcePath))
            return emptyList()
        }
        val tests = mutableListOf<ProducerTest>()
        for ((index, entry) in list.withIndex()) {
            val where = "'tests' entry $index of producer '$producerId'"
            val map = entry as? Map<*, *>
            if (map == null) {
                problems.add(ManifestProblem("$where is not a map", sourcePath))
                continue
            }
            val idea = map["idea"] as? String
            if (idea == null) {
                problems.add(ManifestProblem("$where missing 'idea'", sourcePath))
                continue
            }
            if (!IDEA_ID.matches(idea)) {
                problems.add(ManifestProblem("$where has an invalid idea id: '$idea' (expected idea-<words>-<6 characters>)", sourcePath))
                continue
            }
            val versionRaw = map["version"]
            val version = (versionRaw as? Int) ?: (versionRaw as? Long)?.toInt()
            if (versionRaw == null) {
                problems.add(ManifestProblem("$where missing 'version'", sourcePath))
                continue
            }
            if (version == null || version < 1) {
                problems.add(ManifestProblem("$where has an invalid version: $versionRaw (expected a positive integer)", sourcePath))
                continue
            }
            val kbRaw = map["kb"]
            if (kbRaw != null && (kbRaw !is String || !KB_ID.matches(kbRaw))) {
                problems.add(ManifestProblem("$where has an invalid kb id: $kbRaw (expected kb- and 26 characters, as acadus-kb id prints it)", sourcePath))
                continue
            }
            val test = ProducerTest(kbRaw as String?, idea, version)
            if (test !in tests) tests.add(test)
        }
        if (tests.size > MAX_TESTS) {
            problems.add(ManifestProblem("Producer '$producerId' declares ${tests.size} 'tests' entries; at most $MAX_TESTS are used", sourcePath))
            return tests.take(MAX_TESTS)
        }
        return tests
    }

    private fun parseStringList(raw: Any?): List<String> = when (raw) {
        is List<*> -> raw.filterIsInstance<String>()
        is String -> listOf(raw)
        else -> emptyList()
    }

    /**
     * Merge manifest and run records. A producer only seen in run records (declared at runtime
     * through the Python helper) comes from its most recent successful run. For a producer the
     * manifest declares, the manifest stays authoritative, and the run record only adds artifacts
     * and inputs the manifest doesn't list: replacing it wholesale dropped the manifest's
     * `interpreter`, `args`, `env`, and `cwd` after the first run, and hid later changes to the
     * manifest's own declarations.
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

        for (fromRun in runs.producers) {
            val declared = producerMap[fromRun.id]
            producerMap[fromRun.id] = if (declared == null) fromRun else {
                val declaredIds = declared.artifacts.mapTo(mutableSetOf()) { it.id }
                declared.copy(
                    inputs = (declared.inputs + fromRun.inputs).distinct(),
                    artifacts = declared.artifacts + fromRun.artifacts.filter { it.id !in declaredIds }
                )
            }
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

    companion object {
        /** The id patterns of acadus-kb: an idea, and a knowledge base (kb- and 26 Crockford base32 characters). */
        internal val IDEA_ID = Regex("^idea-[a-z0-9-]+-[a-z2-7]{6}$")
        internal val KB_ID = Regex("^kb-[0-9a-hjkmnp-tv-z]{26}$")
        internal const val MAX_TESTS = 100
    }
}
