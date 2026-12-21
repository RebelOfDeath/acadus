package io.acadus.engine

import com.intellij.openapi.diagnostic.ControlFlowException
import com.intellij.openapi.progress.ProgressManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import io.acadus.model.*
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import org.yaml.snakeyaml.Yaml

class ArtifactManifestParser(private val project: Project) {

    private val json = Json { ignoreUnknownKeys = true }

    /** Reads a run record's bytes; tests replace it to stand in for a read that is cancelled. */
    internal var readRecord: (com.intellij.openapi.vfs.VirtualFile) -> ByteArray = { it.contentsToByteArray() }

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
            // A cancelled read action (a write action came first) restarts the rebuild; it is not a problem with the file.
            if (e is ControlFlowException) throw e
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
                ProgressManager.checkCanceled()
                val content = String(readRecord(child), Charsets.UTF_8)
                // An empty file is a run that has started and not finished: it holds its id until the record replaces it.
                if (content.isBlank()) continue
                val record = RunRecords.parse(content, child.nameWithoutExtension)
                // Only a run that finished: a `running` record has no exit code yet, and reads as 0.
                // An aggregate record is acadus-exp's account of an `experiment aggregate`: it has no script to run,
                // and its artifact id (`aggregate`) is the same for every experiment.
                if (record.isFinished && !record.extra.containsKey("aggregate_of")) {
                    val existing = recordsByProducer[record.producerId]
                    if (existing == null || (record.timestamp ?: "") > (existing.timestamp ?: "")) {
                        recordsByProducer[record.producerId] = record
                    }
                }
            } catch (e: Exception) {
                // The rebuild runs in a non-blocking read action, which a write action cancels and restarts.
                // Reported as a problem, the cancellation used to show "Failed to parse run record: null"
                // for whichever record was being read, after nearly every regeneration.
                if (e is ControlFlowException) throw e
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
        val versionNumber = (version as? Number)?.takeIf { it.toDouble() == it.toInt().toDouble() }?.toInt()
        if (versionNumber != 1 && versionNumber != 2) {
            problems.add(ManifestProblem("Unsupported manifest version: $version", sourcePath))
        }
        // Version 2 is a superset of version 1; an unsupported version is parsed as version 2 so
        // that a newer file still shows what it can.
        val v2 = versionNumber != 1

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

            val runBlock = if (v2) parseRunBlock(map, id, sourcePath, problems) else RunBlock.None
            if (!v2) {
                for (key in V2_KEYS) {
                    if (key in map) problems.add(ManifestProblem("Producer '$id' has '$key', which needs manifest version 2", sourcePath))
                }
            }
            if (runBlock is RunBlock.Invalid) continue

            val script = when (runBlock) {
                is RunBlock.Script -> runBlock.script
                is RunBlock.Other -> ""
                else -> (map["script"] as? String).also {
                    if (it == null) problems.add(ManifestProblem("Producer '$id' missing 'script'", sourcePath))
                } ?: continue
            }

            val interpreter = when (runBlock) {
                is RunBlock.Script -> runBlock.interpreter
                else -> (map["interpreter"] as? String) ?: "project"
            }
            val inputs = parseStringList(map["inputs"])
            val artifacts = parseArtifacts(map["artifacts"], id, sourcePath, problems) +
                parseValuesBlock(map["values"], id, sourcePath, problems)
            val args = if (runBlock is RunBlock.Script) runBlock.args else parseStringList(map["args"])
            @Suppress("UNCHECKED_CAST")
            val env = (map["env"] as? Map<*, *>)
                ?.entries
                ?.associate { (k, v) -> k.toString() to v.toString() }
                ?: emptyMap()
            val cwd = map["cwd"] as? String
            val tests = parseTests(map["tests"], id, sourcePath, problems)

            val params = if (v2) parseParams(map["params"], id, sourcePath, problems) else null
            val paramsStyle = if (v2) parseParamsStyle(map["params_style"], id, sourcePath, problems) else null
            val runKind = (runBlock as? RunBlock.Valid)?.raw?.get("kind")?.let { (it as? JsonPrimitive)?.contentOrNull }
            if (runKind in ENV_ONLY_KINDS && (paramsStyle == "args" || paramsStyle == "both")) {
                problems.add(ManifestProblem("'params_style' in producer '$id' must be 'env' for a $runKind run: parameters reach it as environment variables only", sourcePath))
            }
            val target = if (v2) parseTarget(map["target"], id, sourcePath, problems) else null

            producers.add(
                Producer(
                    id, script, interpreter, inputs, artifacts, args, env, cwd, tests,
                    run = (runBlock as? RunBlock.Valid)?.raw, params = params, paramsStyle = paramsStyle, target = target
                )
            )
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

            // P4: multi-value shorthand; expand at parse time into individual VALUE artifacts.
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
     * Parses the documented `values` shorthand (docs/agents/manuscript/manifest.md), a producer-level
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
     * Parses a producer's optional `tests` list (docs/agents/manuscript/manifest.md): the idea versions its runs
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


    /** What a producer's `run:` block says; [None] when it has none and `script:` stands in. */
    private sealed class RunBlock {
        object None : RunBlock()
        object Invalid : RunBlock()
        sealed class Valid(val raw: JsonObject) : RunBlock()
        class Script(raw: JsonObject, val script: String, val interpreter: String, val args: List<String>) : Valid(raw)
        class Other(raw: JsonObject) : Valid(raw)
    }

    /**
     * Version 2's `run:` block (acadus-exp's `docs/agents/exp/manifest.md`). A block of kind python, r, julia,
     * matlab, octave or stata gives the script, interpreter, and args; the built-in runner runs only the python
     * one. Any other kind is kept as written, and only acadus-exp runs it. A block and a producer-level `script` together are reported, and the
     * block wins.
     */
    private fun parseRunBlock(map: Map<*, *>, id: String, sourcePath: String, problems: MutableList<ManifestProblem>): RunBlock {
        if ("run" !in map) return RunBlock.None
        val block = map["run"] as? Map<*, *>
        if (block == null) {
            problems.add(ManifestProblem("'run' in producer '$id' must be a map", sourcePath))
            return RunBlock.Invalid
        }
        if ("script" in map) problems.add(ManifestProblem("Producer '$id' has both 'script' and 'run'; 'run' is used", sourcePath))
        val kind = block["kind"] as? String
        if (kind == null) {
            problems.add(ManifestProblem("'run' in producer '$id' missing 'kind'", sourcePath))
            return RunBlock.Invalid
        }
        val raw = toJson(block) as JsonObject
        if (kind != "python" && kind !in ScriptLanguage.INTERPRETED_KINDS) return RunBlock.Other(raw)
        val script = block["script"] as? String
        if (script == null) {
            problems.add(ManifestProblem("'run' of kind $kind in producer '$id' missing 'script'", sourcePath))
            return RunBlock.Invalid
        }
        return RunBlock.Script(raw, script, (block["interpreter"] as? String) ?: "project", parseStringList(block["args"]))
    }

    private fun parseParams(raw: Any?, id: String, sourcePath: String, problems: MutableList<ManifestProblem>): JsonObject? {
        if (raw == null) return null
        if (raw !is Map<*, *>) {
            problems.add(ManifestProblem("'params' in producer '$id' must be a map", sourcePath))
            return null
        }
        return toJson(raw) as JsonObject
    }

    private fun parseParamsStyle(raw: Any?, id: String, sourcePath: String, problems: MutableList<ManifestProblem>): String? {
        if (raw == null) return null
        if (raw !in PARAMS_STYLES) {
            problems.add(ManifestProblem("'params_style' in producer '$id' must be one of ${PARAMS_STYLES.joinToString(", ")}", sourcePath))
            return null
        }
        return raw as String
    }

    private fun parseTarget(raw: Any?, id: String, sourcePath: String, problems: MutableList<ManifestProblem>): String? {
        if (raw == null) return null
        if (raw !is String || raw.isBlank()) {
            problems.add(ManifestProblem("'target' in producer '$id' must be a target name", sourcePath))
            return null
        }
        return raw
    }

    /** A YAML value as JSON, keeping what it says (null, booleans, numbers, strings, lists, maps with string keys). */
    private fun toJson(value: Any?): JsonElement = when (value) {
        null -> JsonNull
        is Boolean -> JsonPrimitive(value)
        is Number -> JsonPrimitive(value)
        is Map<*, *> -> JsonObject(value.entries.associate { (k, v) -> k.toString() to toJson(v) })
        is Iterable<*> -> JsonArray(value.map { toJson(it) })
        else -> JsonPrimitive(value.toString())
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
        /** The producer keys manifest version 2 adds. */
        private val V2_KEYS = listOf("run", "params", "params_style", "target")
        private val PARAMS_STYLES = listOf("args", "env", "both")

        /** Run kinds whose scripts get parameters as environment variables only. */
        private val ENV_ONLY_KINDS = setOf("matlab", "stata")
    }
}
