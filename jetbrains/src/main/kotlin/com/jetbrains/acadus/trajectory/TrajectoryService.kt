package com.jetbrains.acadus.trajectory

import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.engine.kb.KnowledgeBaseException
import com.jetbrains.acadus.engine.kb.KnowledgeBaseService
import com.jetbrains.acadus.implementation.ImplementationRecord
import com.jetbrains.acadus.implementation.Plan
import kotlinx.serialization.json.JsonObject
import org.yaml.snakeyaml.Yaml
import java.io.File

class TrajectoryException(message: String) : Exception(message)

/**
 * The trajectory of one idea: acadus-kb's `ideation trajectory` joined with the project's files (see [TrajectoryJoin]).
 * Needs neither side: without a usable knowledge base the project's side is shown with a note, and an idea the
 * project has never seen shows acadus-kb's side alone.
 */
@Service(Service.Level.PROJECT)
class TrajectoryService(private val project: Project) {

    private val base: File get() = File(project.basePath ?: throw TrajectoryException("This project has no base directory on disk."))

    fun load(ideaId: String, indicator: ProgressIndicator? = null): Trajectory {
        val id = ideaId.trim()
        if (id.isEmpty()) throw TrajectoryException("Name the idea (an id like idea-trust-calibration-probe-k3x9q2).")
        val kb = KnowledgeBaseService.getInstance(project)
        var json: JsonObject? = null
        var note: String? = null
        try {
            kb.ideationProblem()?.let { throw KnowledgeBaseException(it) }
            json = kb.ideaTrajectory(id, indicator)
        } catch (e: KnowledgeBaseException) {
            note = "The knowledge base gave no trajectory (${e.message}), so only what the project holds is shown."
        }
        val side = ProjectSideReader.read(base, id)
        if (json == null && side.isEmpty) {
            throw TrajectoryException("Nothing is known about $id: ${note ?: "the knowledge base has no such idea"}, and the project holds no plan, implementation, experiment, or run for it.")
        }
        return TrajectoryJoin.join(id, json, note, side)
    }

    /**
     * The idea a file of the project is about, or null: a plan (`.acadus/plans/<id>.md`), an implementation
     * record (`.acadus/implementations/<id>.json`), or an experiment file (`.acadus/experiments/<id>.yaml`
     * with one `tests` entry; the first when several).
     */
    fun ideaOfFile(path: String): String? {
        val file = File(path).let { if (it.isAbsolute) it else File(base, path) }
        val parent = file.parentFile?.invariantSeparatorsPath.orEmpty()
        return runCatching {
            when {
                parent.endsWith(".acadus/plans") && file.name.endsWith(".md") -> Plan.parse(file.readText())?.idea?.idea
                parent.endsWith(".acadus/implementations") && file.name.endsWith(".json") -> ImplementationRecord.read(file)?.idea?.idea
                parent.endsWith(".acadus/experiments") && file.name.endsWith(".yaml") -> experimentIdea(file)
                else -> null
            }
        }.getOrNull()
    }

    private fun experimentIdea(file: File): String? {
        val doc = Yaml().load<Any?>(file.readText()) as? Map<*, *> ?: return null
        val tests = doc["tests"]
        val first = (if (tests is List<*>) tests.firstOrNull() else tests) as? Map<*, *> ?: return null
        return first["idea"]?.toString()
    }

    companion object {
        fun getInstance(project: Project): TrajectoryService = project.service()
    }
}
