package com.jetbrains.acadus.implementation

import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.LocalFileSystem
import com.jetbrains.acadus.agents.AgentJob
import com.jetbrains.acadus.agents.AgentKind
import com.jetbrains.acadus.agents.AgentLimits
import com.jetbrains.acadus.agents.AgentOutput
import com.jetbrains.acadus.agents.AgentRole
import com.jetbrains.acadus.agents.AgentService
import com.jetbrains.acadus.agents.PromptTemplates
import com.jetbrains.acadus.engine.ArtifactManifestParser
import com.jetbrains.acadus.engine.kb.KnowledgeBaseException
import com.jetbrains.acadus.engine.kb.KnowledgeBaseService
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.io.File
import java.time.Instant
import java.time.temporal.ChronoUnit

/** A failure the person should read as it is: the message says what to do. */
class ImplementationException(message: String) : Exception(message)

/**
 * Plans: `.acadus/plans/<id>.md`. [planFromIdea] reads an idea from the knowledge base and has a
 * `plan` agent job draft the plan; the person edits and approves it ([approve]); the implement
 * flow ([ImplementationService]) builds it and [markImplemented] closes it after a merge.
 */
@Service(Service.Level.PROJECT)
class PlanService(private val project: Project) {

    private val base: File get() = File(project.basePath ?: throw ImplementationException("This project has no base directory on disk."))

    fun list(): List<Plan> =
        Plan.dir(base).listFiles { f -> f.name.endsWith(".md") }.orEmpty().mapNotNull { runCatching { load(it.nameWithoutExtension) }.getOrNull() }
            .sortedByDescending { it.createdAt }

    /** The plan [id], read from disk. Throws [ImplementationException] with the reason when it is missing or does not parse. */
    fun load(id: String): Plan {
        val file = Plan.file(base, id.trim())
        if (!file.isFile) throw ImplementationException("There is no plan $id in .acadus/plans/.")
        val problems = mutableListOf<String>()
        val plan = Plan.parse(file.readText(), problems)
        if (plan == null) throw ImplementationException("Plan $id cannot be read: ${problems.joinToString(" ")}")
        if (plan.id != id.trim()) throw ImplementationException("Plan $id has the id ${plan.id} inside; the file name and the id must match.")
        return plan
    }

    fun write(plan: Plan): File {
        val file = Plan.file(base, plan.id)
        file.parentFile.mkdirs()
        file.writeText(plan.render())
        LocalFileSystem.getInstance().refreshAndFindFileByIoFile(file)
        return file
    }

    /**
     * Drafts a plan for [ideaId] with a `plan` job and writes it as a draft. The idea must exist in
     * the project's knowledge base. [idea] lets a caller that already read the idea pass it.
     */
    fun planFromIdea(ideaId: String, indicator: ProgressIndicator? = null): Plan {
        val kb = KnowledgeBaseService.getInstance(project)
        val idea = try {
            kb.idea(ideaId, indicator)
        } catch (e: KnowledgeBaseException) {
            throw ImplementationException(e.message ?: "The idea could not be read.")
        }
        val template = PromptTemplates.load("plan")
        val prompt = template.render(
            mapOf(
                "idea_id" to idea.id,
                "idea_type" to idea.type,
                "idea_version" to idea.version.toString(),
                "idea_status" to idea.status.ifBlank { "unknown" },
                "idea_statement" to idea.statement,
                "grounding" to idea.grounding.ifEmpty { listOf("No grounding yet.") }.joinToString("\n") { "- $it" },
                "trajectory" to idea.trajectory.ifEmpty { listOf("No events.") }.joinToString("\n") { "- $it" },
                "manifest" to manifestSummary(),
                "languages" to languages()
            )
        )
        val job = AgentJob(
            role = AgentRole.PLAN,
            kind = AgentKind.COMPLETION,
            prompt = prompt,
            output = AgentOutput.JsonSchema(PLAN_SCHEMA),
            limits = AgentLimits(timeoutMs = 10 * 60_000L),
            promptTemplate = template.ref
        )
        val result = project.service<AgentService>().run(job, indicator)
        if (!result.succeeded || result.parsed !is JsonObject) {
            throw ImplementationException("The plan job ${result.status.name.lowercase().replace('_', ' ')}: ${result.error ?: "no plan came back"}")
        }
        val plan = fromJson(result.parsed as JsonObject, idea)
        write(plan)
        return plan
    }

    internal fun fromJson(o: JsonObject, idea: KnowledgeBaseService.KbIdea): Plan {
        // Models answer a little loosely (a list of steps for the approach, null for no target, [] for no
        // parameters), so the reply is read with those variants accepted.
        fun s(k: String) = when (val v = o[k]) {
            is JsonPrimitive -> v.contentOrNull.orEmpty().trim()
            is JsonArray -> v.mapNotNull { (it as? JsonPrimitive)?.contentOrNull?.trim() }.filter { it.isNotEmpty() }.mapIndexed { i, t -> "${i + 1}. $t" }.joinToString("\n")
            else -> ""
        }
        fun list(k: String) = (o[k] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull?.trim() }.filter { it.isNotEmpty() }
        val smokeObj = o["smoke"] as? JsonObject
        val producer = (smokeObj?.get("producer") as? JsonPrimitive)?.contentOrNull?.trim().orEmpty()
            .lowercase().replace(Regex("[^a-z0-9_]+"), "_").trim('_')
        if (producer.isEmpty()) throw ImplementationException("The plan job named no producer to run as the smoke test.")
        val ref = IdeaRef(idea.id, idea.version, idea.kbId)
        val params = (smokeObj?.get("params") as? JsonObject)?.entries?.associate { it.key to ((it.value as? JsonPrimitive)?.contentOrNull ?: it.value.toString()) }.orEmpty()
        val smoke = SmokeConfig(producer, (smokeObj?.get("target") as? JsonPrimitive)?.takeIf { it !is kotlinx.serialization.json.JsonNull }?.contentOrNull?.trim()?.ifBlank { null }, params)
        val title = s("title").ifBlank { idea.title.ifBlank { idea.id } }
        val criteria = mutableListOf(
            "Producer `$producer` is declared in `.acadus/manifest.yaml` with `tests: ${ref.short}`.",
            "The smoke run of `$producer` (configuration below) finishes successfully through the selected runner."
        )
        criteria += list("acceptance_criteria")
        return Plan(
            id = Plan.newId(title),
            idea = ref,
            status = PlanStatus.DRAFT,
            createdAt = now(),
            title = title,
            brief = s("brief"),
            approach = s("approach"),
            acceptanceCriteria = criteria,
            smoke = smoke,
            outOfScope = list("out_of_scope")
        )
    }

    /** Marks a draft plan approved by [by] (the person's name), now. Re-reads the file first so edits are kept. */
    fun approve(id: String, by: String): Plan {
        val plan = load(id)
        if (plan.status == PlanStatus.APPROVED) return plan
        if (plan.status != PlanStatus.DRAFT) throw ImplementationException("Plan $id is ${plan.status.wire}; only a draft can be approved.")
        if (plan.brief.isBlank()) throw ImplementationException("Plan $id has an empty brief. Write what to build before approving.")
        return plan.copy(status = PlanStatus.APPROVED, approvedAt = now(), approvedBy = by.ifBlank { System.getProperty("user.name") ?: "unknown" })
            .also { write(it) }
    }

    fun setStatus(id: String, status: PlanStatus): Plan = load(id).copy(status = status).also { write(it) }

    /** The producers of the project's manifest, one line each, or a note when there are none. */
    fun manifestSummary(): String {
        val manifest = File(base, ".acadus/manifest.yaml")
        if (!manifest.isFile) return "(no manifest yet)"
        val parsed = ArtifactManifestParser(project).parseYamlContent(manifest.readText(), manifest.path)
        if (parsed.producers.isEmpty()) return "(no producers yet)"
        return parsed.producers.joinToString("\n") { p ->
            "- ${p.id}: script ${p.script}, outputs ${p.artifacts.joinToString(", ") { it.id }.ifEmpty { "none" }}" +
                if (p.tests.isNotEmpty()) ", tests ${p.tests.joinToString(", ") { "${it.idea}@${it.version}" }}" else ""
        }
    }

    /** File counts by language, from extensions, skipping hidden, build, and environment folders. */
    fun languages(): String {
        val counts = sortedMapOf<String, Int>()
        val names = mapOf(
            "py" to "Python", "ipynb" to "Jupyter notebook", "r" to "R", "jl" to "Julia", "tex" to "LaTeX", "sh" to "Shell",
            "kt" to "Kotlin", "java" to "Java", "js" to "JavaScript", "ts" to "TypeScript", "rs" to "Rust", "cpp" to "C++", "c" to "C"
        )
        val skip = setOf(".git", ".acadus", ".venv", "venv", "node_modules", "__pycache__", "build", "out", ".idea")
        var seen = 0
        base.walkTopDown().onEnter { it.name !in skip || it == base }.forEach { f ->
            if (f.isFile && seen++ < 20_000) names[f.extension.lowercase()]?.let { counts.merge(it, 1, Int::plus) }
        }
        return if (counts.isEmpty()) "(no source files yet)" else counts.entries.sortedByDescending { it.value }.joinToString("\n") { "- ${it.key}: ${it.value}" }
    }

    companion object {
        fun getInstance(project: Project): PlanService = project.service()

        fun now(): String = Instant.now().truncatedTo(ChronoUnit.SECONDS).toString()

        val PLAN_SCHEMA = """
            {"type":"object","required":["title","brief","approach","acceptance_criteria","smoke","out_of_scope"],
             "properties":{
               "title":{"type":"string"},"brief":{"type":"string"},"approach":{"type":["string","array"]},
               "acceptance_criteria":{"type":"array","items":{"type":"string"}},
               "smoke":{"type":"object","required":["producer"],"properties":{"producer":{"type":"string"},"target":{"type":["string","null"]},"params":{"type":["object","array","null"]}}},
               "out_of_scope":{"type":"array","items":{"type":"string"}}}}
        """.trimIndent()
    }
}
