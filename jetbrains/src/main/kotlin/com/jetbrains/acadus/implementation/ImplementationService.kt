package com.jetbrains.acadus.implementation

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.LocalFileSystem
import com.jetbrains.acadus.agents.AgentJob
import com.jetbrains.acadus.agents.AgentKind
import com.jetbrains.acadus.agents.AgentLimits
import com.jetbrains.acadus.agents.AgentOutput
import com.jetbrains.acadus.agents.AgentPermissions
import com.jetbrains.acadus.agents.AgentResult
import com.jetbrains.acadus.agents.AgentRole
import com.jetbrains.acadus.agents.AgentService
import com.jetbrains.acadus.agents.AgentStatus
import com.jetbrains.acadus.agents.McpServerConfig
import com.jetbrains.acadus.agents.PermissionProfile
import com.jetbrains.acadus.agents.PromptTemplates
import com.jetbrains.acadus.adapters.kb.AcadusKbCli
import com.jetbrains.acadus.engine.ArtifactManifestParser
import com.jetbrains.acadus.engine.kb.KnowledgeBaseService
import com.jetbrains.acadus.model.Producer
import com.jetbrains.acadus.settings.AcadusProjectSettings
import com.jetbrains.acadus.settings.AcadusSettings
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put
import java.io.File

/** What the agent said at the end, in the shape of the `implement/v1` summary. */
data class ImplementationSummary(
    val summary: String,
    val deviations: List<String>,
    val assumptionsChanged: List<String>,
    val hard: List<String>,
    val revisedStatement: String
) {
    companion object {
        fun of(o: JsonObject): ImplementationSummary {
            fun s(k: String) = (o[k] as? JsonPrimitive)?.contentOrNull.orEmpty().trim()
            fun l(k: String) = (o[k] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull?.trim() }.filter { it.isNotEmpty() }
            return ImplementationSummary(s("summary"), l("deviations"), l("assumptions_changed"), l("hard"), s("revised_statement"))
        }
    }
}

/** A job that is ready to run: the branch and the worktree exist and the running record is committed on the branch. */
class PreparedImplementation(
    val plan: Plan,
    val record: ImplementationRecord,
    val worktree: File,
    val job: AgentJob,
    val warnings: List<String>
)

class ImplementationOutcome(
    val record: ImplementationRecord,
    val worktree: File,
    val agent: AgentResult,
    val summary: ImplementationSummary?,
    val warnings: List<String>
) {
    val done: Boolean get() = record.state == ImplementationRecord.DONE
}

/**
 * The implement flow: [prepare] makes the branch and the worktree and writes the running record,
 * [execute] runs the `implement` job and then the definition of done, and finalizes the record on
 * the branch. Merging stays with the person.
 */
@Service(Service.Level.PROJECT)
class ImplementationService(private val project: Project) {

    /** Replaced by tests. */
    @Volatile
    internal var smokeRunner: SmokeRunner = RunnerSmokeRunner(project)

    private val base: File get() = File(project.basePath ?: throw ImplementationException("This project has no base directory on disk."))
    private val plans: PlanService get() = project.service()

    /** The folder worktrees go under: the setting, else `<project parent>/.acadus-worktrees/<project>/`. */
    fun worktreeRoot(): File {
        val configured = AcadusProjectSettings.getInstance(project).state.implementationWorktreeRoot.trim()
        if (configured.isNotEmpty()) return File(configured)
        val dir = base.canonicalFile
        return File(File(dir.parentFile ?: dir, ".acadus-worktrees"), dir.name)
    }

    fun worktreePath(planId: String): File = File(worktreeRoot(), planId)

    fun branchName(planId: String) = "acadus/$planId"

    fun prepare(planId: String, commitPlan: Boolean = false): PreparedImplementation {
        val plan = plans.load(planId)
        if (plan.status != PlanStatus.APPROVED) {
            throw ImplementationException("Plan ${plan.id} is ${plan.status.wire}. Only an approved plan can be implemented.")
        }
        val git = GitWork(base)
        if (!git.isRepository()) throw ImplementationException("The project is not a git repository, and an implementation needs a branch. Run `git init` and make a first commit.")
        val baseCommit = git.head() ?: throw ImplementationException("The project has no commits yet. Commit once, so the branch has something to start from.")
        val warnings = mutableListOf<String>()

        val rel = ".acadus/plans/${plan.id}.md"
        if (!git.isCommittedUnchanged(rel)) {
            if (!commitPlan) {
                throw ImplementationException("The plan file $rel is not committed as it is on disk, so the worktree would not have it. Commit it first, or let Acadus commit it.")
            }
            git.commitFiles("Add plan ${plan.id}", rel)
        }
        val commit = git.head()!!
        val dirty = git.dirtyPaths(ignoring = listOf(".acadus/runs/", ".acadus/agent-jobs/"))
        if (dirty.isNotEmpty()) {
            warnings += "${dirty.size} file(s) in the project have uncommitted changes. The branch starts from commit ${commit.take(10)}, so the agent does not see them."
        }

        val branch = branchName(plan.id)
        if (git.branchExists(branch)) {
            throw ImplementationException("The branch $branch already exists, so this plan was implemented or started before. Review or delete that branch (and its worktree) before starting again.")
        }
        val root = worktreeRoot()
        if (root.canonicalFile.toPath().startsWith(base.canonicalFile.toPath())) {
            throw ImplementationException("The worktree folder ${root.path} is inside the project. Choose a folder outside it in Settings > Tools > Acadus.")
        }
        if (!root.isDirectory && !root.mkdirs()) throw ImplementationException("The worktree folder ${root.path} does not exist and could not be created. Choose another in Settings > Tools > Acadus.")
        val worktree = worktreePath(plan.id)
        if (worktree.exists()) throw ImplementationException("${worktree.path} already exists. Remove it or choose another worktree folder.")

        val template = PromptTemplates.load("implement")
        val resolved = project.service<AgentService>().resolve(AgentRole.IMPLEMENT)
        val implId = "impl-${plan.id.removePrefix("plan-").dropLast(7).ifEmpty { "work" }}-${Plan.suffix()}"
        val jobPlaceholder = AgentJob(role = AgentRole.IMPLEMENT, kind = AgentKind.AGENTIC, prompt = "")

        try {
            git.worktreeAdd(worktree, branch, commit)
        } catch (e: GitFailure) {
            throw ImplementationException("The worktree could not be created: ${e.message}")
        }
        val record = ImplementationRecord(
            id = implId,
            plan = plan.id,
            idea = RecordIdea(plan.idea.idea, plan.idea.version, plan.idea.kb),
            agent = RecordAgent(jobPlaceholder.id, resolved.engineId, resolved.model),
            branch = branch,
            baseCommit = commit,
            headCommit = null,
            producers = emptyList(),
            checks = emptyList(),
            state = ImplementationRecord.RUNNING,
            createdAt = PlanService.now(),
            endedAt = null
        )
        try {
            ImplementationRecord.write(worktree, record)
            GitWork(worktree).commitFiles("Start implementation ${record.id}", ".acadus/implementations/${record.id}.json")
        } catch (e: Exception) {
            git.worktreeRemove(worktree)
            git.deleteBranch(branch)
            throw ImplementationException("The implementation record could not be committed on the branch: ${e.message}")
        }

        val system = template.render(
            mapOf(
                "plan_id" to plan.id, "idea_ref" to plan.idea.short, "idea_id" to plan.idea.idea,
                "idea_version" to plan.idea.version.toString(), "branch" to branch, "base_commit" to commit
            )
        )
        val settings = AcadusSettings.getInstance().state
        // `acadus-kb serve mcp --read-only` offers no tool that writes or costs money, so every engine may have it and
        // nothing needs denying. An older acadus-kb has no such flag (its `serve --help` does not list it): the server
        // then goes only to an engine that can deny its write tools by name (KB_DENY_ENGINES), with a warning for the others.
        val kbFlag = settings.implementMcpKb && runCatching { KnowledgeBaseService.getInstance(project).mcpReadOnlySupported() }.getOrDefault(false)
        val kbReadOnly = kbFlag || resolved.engineId in KB_DENY_ENGINES
        val denyKbTools = !kbFlag && kbReadOnly
        if (settings.implementMcpKb && !kbReadOnly) {
            warnings += "acadus-kb was not given to the agent: this acadus-kb has no read-only MCP mode (`serve mcp --read-only`), and the engine ${resolved.engineId} cannot deny tools by name. " +
                "Upgrade acadus-kb, or use claude-cli for the implement role to let the agent read the knowledge base. The plan already holds the idea."
        }
        val job = jobPlaceholder.copy(
            prompt = planPrompt(plan),
            systemPrompt = system,
            workspace = worktree,
            permissions = AgentPermissions(PermissionProfile.EDIT_AND_RUN, deniedTools = if (denyKbTools) KB_WRITE_TOOLS.map { "mcp__acadus-kb__$it" } else emptyList()),
            mcp = mcpServers(worktree, withKb = kbReadOnly, kbFlag = kbFlag),
            output = AgentOutput.JsonSchema(SUMMARY_SCHEMA),
            limits = AgentLimits(timeoutMs = settings.implementTimeoutMinutes.coerceAtLeast(1) * 60_000L, maxCostUsd = settings.implementMaxCostUsd.takeIf { it > 0 }),
            promptTemplate = template.ref
        )
        return PreparedImplementation(plan, record, worktree, job, warnings)
    }

    /** Runs the job, then the checks, then writes the final record. Never throws for a job that fails: the record says so. */
    fun execute(prepared: PreparedImplementation, indicator: ProgressIndicator? = null): ImplementationOutcome {
        val result = project.service<AgentService>().run(prepared.job, indicator)
        val summary = (result.parsed as? JsonObject)?.let { ImplementationSummary.of(it) }
        val record = finalize(prepared, result, indicator)
        if (summary != null) saveSummary(prepared.job.id, summary)
        return ImplementationOutcome(record, prepared.worktree, result, summary, prepared.warnings)
    }

    /** `prepare` and `execute` in one call. */
    fun implement(planId: String, commitPlan: Boolean = false, indicator: ProgressIndicator? = null): ImplementationOutcome =
        execute(prepare(planId, commitPlan), indicator)

    private fun finalize(p: PreparedImplementation, result: AgentResult, indicator: ProgressIndicator?): ImplementationRecord {
        val git = GitWork(p.worktree)
        val recordPath = ".acadus/implementations/${p.record.id}.json"
        val now = PlanService.now()

        if (result.status == AgentStatus.CANCELLED) {
            val head = git.head()
            val abandoned = p.record.copy(headCommit = head, state = ImplementationRecord.ABANDONED, endedAt = now)
            commitRecord(p.worktree, abandoned, "Record that implementation ${p.record.id} was abandoned")
            return abandoned
        }

        val leftovers = runCatching {
            git.addAllExceptRecords()
            if (git.hasStaged()) git.commit("Commit the remaining changes of implementation ${p.record.id}")
            true
        }.getOrDefault(false)
        val head = git.head() ?: p.record.baseCommit

        val manifestFile = File(p.worktree, ".acadus/manifest.yaml")
        val parser = ArtifactManifestParser(project)
        var problems: List<String> = emptyList()
        var producers: List<Producer> = emptyList()
        if (!manifestFile.isFile) {
            problems = listOf("There is no .acadus/manifest.yaml in the worktree.")
        } else {
            try {
                val parsed = parser.parseYamlContent(manifestFile.readText(), manifestFile.path)
                producers = parsed.producers
                problems = parsed.problems.map { it.message }
            } catch (e: Exception) {
                problems = listOf("The manifest cannot be read: ${e.message}")
            }
        }
        val before = git.showFile(p.record.baseCommit, ".acadus/manifest.yaml")?.let {
            runCatching { parser.parseYamlContent(it, ".acadus/manifest.yaml").producers }.getOrDefault(emptyList())
        }.orEmpty().associateBy { it.id }
        val changed = producers.filter { before[it.id] != it }

        val checks = mutableListOf<RecordCheck>()
        val manifestOk = problems.isEmpty()
        checks += RecordCheck(
            ImplementationRecord.CHECK_MANIFEST, if (manifestOk) "passed" else "failed",
            if (manifestOk) null else problems.joinToString("; ").take(1500)
        )
        val idea = p.plan.idea
        val testing = changed.filter { c -> c.tests.any { it.idea == idea.idea && it.version == idea.version } }
        checks += when {
            testing.isNotEmpty() -> RecordCheck(ImplementationRecord.CHECK_TESTS, "passed", null)
            changed.isEmpty() -> RecordCheck(ImplementationRecord.CHECK_TESTS, "failed", "The manifest has no added or changed producer, so none declares tests: ${idea.short}.")
            else -> RecordCheck(
                ImplementationRecord.CHECK_TESTS, "failed",
                "No added or changed producer (${changed.joinToString(", ") { it.id }}) declares tests: ${idea.short}."
            )
        }
        val agentOk = result.succeeded || result.status == AgentStatus.INVALID_OUTPUT
        // An agent may rename the planned producer to fit the manifest's rules. When the planned id is gone and exactly
        // one producer was added or changed, that one is the smoke producer, and the check's message says so.
        val planned = producers.firstOrNull { it.id == p.plan.smoke.producer }
        val renamed = if (planned == null && changed.size == 1) changed.single() else null
        val smokeProducer = planned ?: renamed
        checks += when {
            !agentOk -> RecordCheck(ImplementationRecord.CHECK_SMOKE, "skipped", "The agent job ended as ${result.status.name.lowercase().replace('_', ' ')}, so the smoke run was not started.")
            !manifestOk -> RecordCheck(ImplementationRecord.CHECK_SMOKE, "skipped", "The manifest is not valid, so the smoke run was not started.")
            smokeProducer == null -> RecordCheck(ImplementationRecord.CHECK_SMOKE, "failed", "The plan's smoke producer '${p.plan.smoke.producer}' is not in the manifest.")
            else -> {
                val smoke = runCatching { smokeRunner.run(p.worktree, smokeProducer, p.plan.smoke, indicator) }
                    .getOrElse { SmokeResult(false, null, "The smoke run could not start: ${it.message}") }
                val note = renamed?.let { " (the plan named '${p.plan.smoke.producer}'; ran '${it.id}', the only producer added or changed)" }.orEmpty()
                RecordCheck(ImplementationRecord.CHECK_SMOKE, if (smoke.passed) "passed" else "failed", (smoke.message.orEmpty() + note).take(1900).ifBlank { null })
            }
        }
        val allPassed = checks.all { it.status == "passed" } && agentOk
        val final = p.record.copy(
            headCommit = head,
            producers = changed.map { it.id },
            checks = checks,
            state = if (allPassed) ImplementationRecord.DONE else ImplementationRecord.FAILED,
            endedAt = now
        )
        commitRecord(p.worktree, final, "Record the outcome of implementation ${p.record.id}")
        if (!leftovers) { /* the record already names the head; nothing more to do */ }
        return final
    }

    private fun commitRecord(worktree: File, record: ImplementationRecord, message: String) {
        ImplementationRecord.write(worktree, record)
        runCatching { GitWork(worktree).commitFiles(message, ".acadus/implementations/${record.id}.json") }
    }

    private fun summaryFile(jobId: String) = File(base, ".acadus/agent-jobs/$jobId.summary.json")

    /** Keeps the agent's summary next to its job record (local, not in git), so feedback can be drafted later. */
    private fun saveSummary(jobId: String, s: ImplementationSummary) {
        runCatching {
            val f = summaryFile(jobId)
            f.parentFile.mkdirs()
            f.writeText(kotlinx.serialization.json.buildJsonObject {
                put("summary", s.summary)
                put("deviations", JsonArray(s.deviations.map { JsonPrimitive(it) }))
                put("assumptions_changed", JsonArray(s.assumptionsChanged.map { JsonPrimitive(it) }))
                put("hard", JsonArray(s.hard.map { JsonPrimitive(it) }))
                put("revised_statement", s.revisedStatement)
            }.toString())
        }
    }

    /** The summary the agent gave for [planId]'s newest implementation, or null when it gave none. */
    fun loadSummary(planId: String): ImplementationSummary? {
        val record = findRecord(planId)?.first ?: return null
        val f = summaryFile(record.agent.jobId).takeIf { it.isFile } ?: return null
        return runCatching { ImplementationSummary.of(kotlinx.serialization.json.Json.parseToJsonElement(f.readText()) as JsonObject) }.getOrNull()
    }

    /** Adds the filed proposals' ids to the record on the branch and commits it. */
    fun recordSuggestions(planId: String, ids: List<String>): ImplementationRecord {
        val (record, dir) = findRecord(planId) ?: throw ImplementationException("There is no implementation record for plan $planId.")
        val updated = record.copy(suggestions = (record.suggestions + ids).distinct())
        commitRecord(dir, updated, "Record the suggestions filed for implementation ${record.id}")
        return updated
    }

    /** The newest record of [planId] and the checkout (worktree or project) that holds it. */
    fun findRecord(planId: String): Pair<ImplementationRecord, File>? {
        val candidates = listOf(worktreePath(planId), base).filter { it.isDirectory }
        return candidates.flatMap { dir -> ImplementationRecord.all(dir).filter { it.plan == planId }.map { it to dir } }
            .maxByOrNull { it.first.createdAt }
    }

    /** Whether the branch of [planId]'s implementation is merged into the project's current HEAD. */
    fun isMerged(planId: String): Boolean {
        val git = GitWork(base)
        val head = git.head() ?: return false
        val tip = git.resolve(branchName(planId)) ?: findRecord(planId)?.first?.headCommit ?: return false
        val started = findRecord(planId)?.first?.baseCommit
        return tip != started && git.isAncestor(tip, head)
    }

    private fun planPrompt(plan: Plan): String = "Implement this plan.\n\n" + plan.render()

    private fun mcpServers(worktree: File, withKb: Boolean, kbFlag: Boolean): List<McpServerConfig> {
        val s = AcadusSettings.getInstance().state
        val servers = mutableListOf<McpServerConfig>()
        if (s.implementMcpIde) IdeMcp.url()?.let { servers += McpServerConfig.Http("acadus-ide", it) }
        if (s.implementMcpKb && withKb) {
            val kb = KnowledgeBaseService.getInstance(project)
            runCatching {
                val exe = AcadusKbCli.resolveExecutable(s.acadusKbExecutablePath)
                if (exe != null && kb.isPresent()) servers += McpServerConfig.Stdio("acadus-kb", exe, listOf("--kb", kb.root().path, "serve", "mcp") + if (kbFlag) listOf("--read-only") else emptyList())
            }
        }
        if (s.implementMcpExp) {
            val exe = com.jetbrains.acadus.adapters.exp.AcadusExpCli.resolve(project)?.path
            if (exe != null) servers += McpServerConfig.Stdio("acadus-exp", exe, listOf("--project", worktree.path, "serve", "mcp"))
        }
        return servers
    }

    companion object {
        fun getInstance(project: Project): ImplementationService = project.service()

        /** The engines that can deny a tool by its name under EDIT_AND_RUN (codex-cli refuses such a job). Used only with an acadus-kb that has no `--read-only` MCP mode. */
        val KB_DENY_ENGINES = setOf("claude-cli")

        /** acadus-kb tools that write (they file proposals or start sessions); denied when the server has no `--read-only` mode. */
        val KB_WRITE_TOOLS = listOf(
            "mark", "propose", "idea_suggest", "idea_ground", "idea_edit", "idea_contribute",
            "session_new", "session_say", "session_recap", "result_record", "transcript_extract"
        )

        val SUMMARY_SCHEMA = """
            {"type":"object","required":["summary","deviations","assumptions_changed","hard"],
             "properties":{"summary":{"type":"string"},
               "deviations":{"type":"array","items":{"type":"string"}},
               "assumptions_changed":{"type":"array","items":{"type":"string"}},
               "hard":{"type":"array","items":{"type":"string"}},
               "revised_statement":{"type":"string"}}}
        """.trimIndent()
    }
}

/** The address of the IDE's own MCP server, when it is running. Read by reflection: the server's service is not public API. */
object IdeMcp {
    fun url(): String? = runCatching {
        val clazz = Class.forName("com.intellij.mcpserver.impl.McpServerService")
        val service = ApplicationManager.getApplication().getService(clazz) ?: return null
        if (clazz.getMethod("isRunning").invoke(service) != true) return null
        clazz.getMethod("getServerSseUrl").invoke(service) as? String
    }.getOrNull()
}
