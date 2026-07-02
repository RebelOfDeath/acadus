package com.jetbrains.acadus.engine

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.guessProjectDir
import com.intellij.openapi.vfs.LocalFileSystem
import com.jetbrains.acadus.model.ArtifactDecl
import com.jetbrains.acadus.model.ArtifactKind
import com.jetbrains.acadus.model.Producer
import org.yaml.snakeyaml.DumperOptions
import org.yaml.snakeyaml.Yaml
import java.io.File

/**
 * Safe, merging writes to `.acadus/manifest.yaml` (A0).
 *
 * - Never overwrites existing unknown keys.
 * - Generates a suffix (`_2`, `_3`) on artifact id collisions and reports them.
 * - Writes atomically (temp file → rename).
 * - Triggers [ProvenanceGraphService.rebuild] and publishes [AcadusEvents.graphRebuilt] after each write.
 */
@Service(Service.Level.PROJECT)
class ManifestWriteService(private val project: Project) {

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

        val resolvedProducerId = producerId ?: script.substringAfterLast('/').removeSuffix(".py")
        @Suppress("UNCHECKED_CAST")
        val producers = (doc.getOrPut("producers") { mutableListOf<Any>() } as MutableList<Any>)

        @Suppress("UNCHECKED_CAST")
        val existingProducer = producers.filterIsInstance<MutableMap<String, Any>>()
            .firstOrNull { it["id"] == resolvedProducerId }

        val uniqueArtifactId = ensureUniqueArtifactId(doc, artifact.id, resolvedProducerId, problems)
        val artifactMap = buildArtifactMap(artifact.copy(id = uniqueArtifactId))

        val created: Boolean
        if (existingProducer != null) {
            @Suppress("UNCHECKED_CAST")
            val artifacts = (existingProducer.getOrPut("artifacts") { mutableListOf<Any>() } as MutableList<Any>)
            artifacts.add(artifactMap)
            created = false
        } else {
            val producerMap = mutableMapOf<String, Any>(
                "id" to resolvedProducerId,
                "script" to script
            )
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

    /** Registers a whole producer (id, script, interpreter, inputs, artifacts). */
    fun registerProducer(producer: Producer): WriteOutcome {
        val problems = mutableListOf<String>()
        val doc = loadOrCreate()

        @Suppress("UNCHECKED_CAST")
        val producers = (doc.getOrPut("producers") { mutableListOf<Any>() } as MutableList<Any>)

        @Suppress("UNCHECKED_CAST")
        val existing = producers.filterIsInstance<MutableMap<String, Any>>()
            .firstOrNull { it["id"] == producer.id }

        if (existing != null) {
            // Merge artifacts into existing producer.
            @Suppress("UNCHECKED_CAST")
            val existingArtifacts = (existing.getOrPut("artifacts") { mutableListOf<Any>() } as MutableList<Any>)
            for (artifact in producer.artifacts) {
                val uniqueId = ensureUniqueArtifactId(doc, artifact.id, producer.id, problems)
                existingArtifacts.add(buildArtifactMap(artifact.copy(id = uniqueId)))
            }
            save(doc)
            triggerRebuild()
            return WriteOutcome(producer.id, producer.artifacts.firstOrNull()?.id ?: "", false, problems)
        }

        val producerMap = mutableMapOf<String, Any>("id" to producer.id, "script" to producer.script)
        if (producer.interpreter != "project") producerMap["interpreter"] = producer.interpreter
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

    // --- Internals ---

    private fun loadOrCreate(): MutableMap<String, Any> {
        val file = manifestFile()
        if (!file.exists()) {
            return mutableMapOf("version" to 1, "producers" to mutableListOf<Any>())
        }
        return try {
            @Suppress("UNCHECKED_CAST")
            (Yaml().load<Any>(file.readText()) as? MutableMap<String, Any>)?.toMutableMap()
                ?: mutableMapOf("version" to 1, "producers" to mutableListOf<Any>())
        } catch (_: Exception) {
            mutableMapOf("version" to 1, "producers" to mutableListOf<Any>())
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
        tmp.renameTo(file)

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

    private fun manifestFile(): File {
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
