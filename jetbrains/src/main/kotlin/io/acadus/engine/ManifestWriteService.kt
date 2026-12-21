package io.acadus.engine

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.LocalFileSystem
import io.acadus.model.ArtifactDecl
import io.acadus.model.ArtifactKind
import io.acadus.model.Producer
import io.acadus.settings.AcadusProjectSettings
import org.yaml.snakeyaml.DumperOptions
import org.yaml.snakeyaml.Yaml
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/**
 * Safe, merging writes to `.acadus/manifest.yaml` (A0).
 *
 * - Never overwrites existing unknown keys.
 * - Generates a suffix (`_2`, `_3`) on artifact id collisions and reports them.
 * - Writes atomically (temp file → rename).
 * - Refuses to write over a manifest it can't read, throwing [ManifestUnreadableException].
 * - Triggers [ProvenanceGraphService.rebuild] and publishes [AcadusEvents.graphRebuilt] after each write.
 */
@Service(Service.Level.PROJECT)
open class ManifestWriteService(private val project: Project) {

    /**
     * The manifest exists but isn't a YAML mapping of the expected shape. Writing anyway would
     * replace it with a document holding only the new entry, so the write is aborted instead.
     */
    class ManifestUnreadableException(message: String, cause: Throwable? = null) : Exception(message, cause)

    data class WriteOutcome(
        val producerId: String,
        val artifactId: String,
        val created: Boolean,
        val problems: List<String>
    )

    /**
     * Declares a new artifact under an existing or new producer.
     * [producerId] null → derive from script filename stem.
     */
    fun declareArtifact(
        script: String,
        producerId: String?,
        artifact: ArtifactDecl,
        extraInputs: List<String> = emptyList()
    ): WriteOutcome {
        val problems = mutableListOf<String>()
        val doc = loadOrCreate()

        val resolvedProducerId = producerId ?: ScriptLanguage.producerIdFor(script)
        val producers = listAt(doc, "producers")

        @Suppress("UNCHECKED_CAST")
        val existingProducer = producers.filterIsInstance<MutableMap<String, Any>>()
            .firstOrNull { it["id"] == resolvedProducerId }

        val uniqueArtifactId = ensureUniqueArtifactId(doc, artifact.id, resolvedProducerId, problems)
        val artifactMap = buildArtifactMap(artifact.copy(id = uniqueArtifactId))

        val created: Boolean
        if (existingProducer != null) {
            val artifacts = listAt(existingProducer, "artifacts")
            artifacts.add(artifactMap)
            created = false
        } else {
            val producerMap = mutableMapOf<String, Any>("id" to resolvedProducerId)
            putScript(doc, producerMap, script, "project")
            if (extraInputs.isNotEmpty()) {
                producerMap["inputs"] = extraInputs.toMutableList<Any>()
            }
            producerMap["artifacts"] = mutableListOf(artifactMap)
            producers.add(producerMap)
            created = true
        }

        save(doc)
        triggerRebuild()

        return WriteOutcome(resolvedProducerId, uniqueArtifactId, created, problems)
    }

    /**
     * Writes how [producerMap] runs [script]. A Python script is `script:` (and `interpreter:`, when it is
     * not the project's), as before. A script in another language gets the `run:` block of its kind, which
     * needs manifest version 2, so the manifest is raised to 2 (version 2 is a superset).
     */
    private fun putScript(doc: MutableMap<String, Any>, producerMap: MutableMap<String, Any>, script: String, interpreter: String) {
        val language = ScriptLanguage.forPath(script, mPreference())
        if (language == null || !language.needsRunBlock) {
            producerMap["script"] = script
            if (interpreter != "project") producerMap["interpreter"] = interpreter
            return
        }
        doc["version"] = 2
        val run = mutableMapOf<String, Any>("kind" to language.runKind, "script" to script)
        if (interpreter != "project") run["interpreter"] = interpreter
        producerMap["run"] = run
    }

    private fun mPreference(): String =
        runCatching { AcadusProjectSettings.getInstance(project).languagesMPreference() }.getOrDefault(ScriptLanguage.M_MATLAB)

    /** Registers a whole producer (id, script, interpreter, inputs, artifacts). */
    fun registerProducer(producer: Producer): WriteOutcome {
        val problems = mutableListOf<String>()
        val doc = loadOrCreate()
        val producers = listAt(doc, "producers")

        @Suppress("UNCHECKED_CAST")
        val existing = producers.filterIsInstance<MutableMap<String, Any>>()
            .firstOrNull { it["id"] == producer.id }

        if (existing != null) {
            // Merge artifacts into existing producer.
            val existingArtifacts = listAt(existing, "artifacts")
            for (artifact in producer.artifacts) {
                val uniqueId = ensureUniqueArtifactId(doc, artifact.id, producer.id, problems)
                existingArtifacts.add(buildArtifactMap(artifact.copy(id = uniqueId)))
            }
            save(doc)
            triggerRebuild()
            return WriteOutcome(producer.id, producer.artifacts.firstOrNull()?.id ?: "", false, problems)
        }

        val producerMap = mutableMapOf<String, Any>("id" to producer.id)
        putScript(doc, producerMap, producer.script, producer.interpreter)
        if (producer.inputs.isNotEmpty()) producerMap["inputs"] = producer.inputs.toMutableList<Any>()
        producerMap["artifacts"] = producer.artifacts.map { artifact ->
            val uniqueId = ensureUniqueArtifactId(doc, artifact.id, producer.id, problems)
            buildArtifactMap(artifact.copy(id = uniqueId))
        }.toMutableList<Any>()
        producers.add(producerMap)

        save(doc)
        triggerRebuild()

        return WriteOutcome(producer.id, producer.artifacts.firstOrNull()?.id ?: "", true, problems)
    }

    /**
     * Declares a value artifact that reads an experiment file (an aggregate or a pinned run) on
     * the producer [producerId], creating the producer with [runBlock] and [inputs] when the
     * manifest has none. Idempotent: an artifact of that producer with the same path and selector
     * is reused and its id returned (`created` false). A `run:` block needs manifest version 2, so
     * a version 1 manifest is raised to 2 (version 2 is a superset).
     */
    fun declareExperimentValue(
        producerId: String,
        runBlock: Map<String, Any>,
        inputs: List<String>,
        artifact: ArtifactDecl
    ): WriteOutcome {
        val problems = mutableListOf<String>()
        val doc = loadOrCreate()
        doc["version"] = 2
        val producers = listAt(doc, "producers")

        @Suppress("UNCHECKED_CAST")
        val existing = producers.filterIsInstance<MutableMap<String, Any>>().firstOrNull { it["id"] == producerId }
        if (existing != null) {
            val artifacts = listAt(existing, "artifacts")
            val same = artifacts.filterIsInstance<Map<*, *>>().firstOrNull { it["path"] == artifact.path && it["selector"] == artifact.selector }
            if (same != null) return WriteOutcome(producerId, same["id"] as String, false, problems)
            val id = ensureUniqueArtifactId(doc, artifact.id, producerId, problems)
            artifacts.add(buildArtifactMap(artifact.copy(id = id)))
            save(doc)
            triggerRebuild()
            return WriteOutcome(producerId, id, false, problems)
        }
        val id = ensureUniqueArtifactId(doc, artifact.id, producerId, problems)
        val producerMap = mutableMapOf<String, Any>("id" to producerId, "run" to runBlock.toMutableMap())
        if (inputs.isNotEmpty()) producerMap["inputs"] = inputs.toMutableList<Any>()
        producerMap["artifacts"] = mutableListOf<Any>(buildArtifactMap(artifact.copy(id = id)))
        producers.add(producerMap)
        save(doc)
        triggerRebuild()
        return WriteOutcome(producerId, id, true, problems)
    }

    /** Points the artifact [artifactId] at another [path] (and [selector], when given). False when no producer declares it. */
    fun repointArtifact(artifactId: String, path: String, selector: String? = null): Boolean {
        val doc = loadOrCreate()
        var changed = false
        for (producer in listAt(doc, "producers").filterIsInstance<MutableMap<*, *>>()) {
            @Suppress("UNCHECKED_CAST")
            val artifacts = (producer["artifacts"] as? MutableList<Any>) ?: continue
            for (a in artifacts.filterIsInstance<MutableMap<*, *>>()) {
                if (a["id"] != artifactId) continue
                @Suppress("UNCHECKED_CAST")
                (a as MutableMap<String, Any>)["path"] = path
                if (selector != null) a["selector"] = selector
                changed = true
            }
        }
        if (changed) { save(doc); triggerRebuild() }
        return changed
    }

    // --- Internals ---

    private fun loadOrCreate(): MutableMap<String, Any> {
        val file = manifestFile()
        if (!file.exists()) return emptyDocument()

        val loaded = try {
            Yaml().load<Any?>(file.readText())
        } catch (e: Exception) {
            throw ManifestUnreadableException("${file.name} is not valid YAML, so it was left unchanged: ${e.message}", e)
        }
        @Suppress("UNCHECKED_CAST")
        return when (loaded) {
            null -> emptyDocument() // blank file
            is Map<*, *> -> (loaded as Map<String, Any>).toMutableMap()
            else -> throw ManifestUnreadableException(
                "${file.name} must be a YAML mapping with a 'producers' list, so it was left unchanged."
            )
        }
    }

    private fun emptyDocument(): MutableMap<String, Any> = mutableMapOf("version" to 1, "producers" to mutableListOf<Any>())

    /** The list under [key], created if absent. Anything else there is a hand-edit this must not overwrite. */
    private fun listAt(map: MutableMap<String, Any>, key: String): MutableList<Any> {
        @Suppress("UNCHECKED_CAST")
        return when (val value = map.getOrPut(key) { mutableListOf<Any>() }) {
            is MutableList<*> -> value as MutableList<Any>
            else -> throw ManifestUnreadableException(
                "'$key' in the manifest must be a list, so the manifest was left unchanged."
            )
        }
    }

    private fun save(doc: MutableMap<String, Any>) {
        val file = manifestFile()
        file.parentFile.mkdirs()

        val options = DumperOptions().apply {
            defaultFlowStyle = DumperOptions.FlowStyle.BLOCK
            isPrettyFlow = true
            indent = 2
        }
        val yaml = Yaml(options)
        val tmp = File(file.parent, "${file.name}.tmp")
        tmp.writeText(yaml.dump(doc))
        // File.renameTo returns false on Windows when the target exists, which silently dropped
        // every write over an existing manifest there.
        Files.move(tmp.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)

        // Refresh VFS so IntelliJ picks up the change.
        ApplicationManager.getApplication().invokeLater {
            LocalFileSystem.getInstance().refreshAndFindFileByIoFile(file)
        }
    }

    private fun triggerRebuild() {
        ApplicationManager.getApplication().executeOnPooledThread {
            project.service<ProvenanceGraphService>().rebuild()
            ApplicationManager.getApplication().invokeLater {
                if (!project.isDisposed) {
                    project.messageBus.syncPublisher(AcadusEvents.TOPIC).graphRebuilt()
                }
            }
        }
    }

    protected open fun manifestFile(): File {
        val base = project.guessProjectDir()?.path ?: project.basePath ?: ""
        return File(base, ".acadus/manifest.yaml")
    }

    private fun ensureUniqueArtifactId(
        doc: MutableMap<String, Any>,
        desiredId: String,
        producerId: String,
        problems: MutableList<String>
    ): String {
        val allIds = collectArtifactIds(doc)
        if (desiredId !in allIds) return desiredId

        var suffix = 2
        while ("${desiredId}_$suffix" in allIds) suffix++
        val newId = "${desiredId}_$suffix"
        problems.add("Artifact id '$desiredId' already exists in producer '$producerId'; using '$newId'")
        return newId
    }

    private fun collectArtifactIds(doc: MutableMap<String, Any>): Set<String> {
        @Suppress("UNCHECKED_CAST")
        val producers = doc["producers"] as? List<*> ?: return emptySet()
        return producers.filterIsInstance<Map<*, *>>()
            .flatMap { p ->
                (p["artifacts"] as? List<*> ?: emptyList<Any>())
                    .filterIsInstance<Map<*, *>>()
                    .mapNotNull { a -> a["id"] as? String }
            }.toSet()
    }

    private fun buildArtifactMap(artifact: ArtifactDecl): MutableMap<String, Any> {
        val map = mutableMapOf<String, Any>(
            "id" to artifact.id,
            "kind" to artifact.kind.name.lowercase(),
            "path" to artifact.path
        )
        if (artifact.selector != null) map["selector"] = artifact.selector
        if (artifact.format != null) map["format"] = artifact.format
        return map
    }
}
