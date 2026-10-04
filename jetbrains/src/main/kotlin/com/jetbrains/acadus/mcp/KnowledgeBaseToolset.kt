package com.jetbrains.acadus.mcp

import com.intellij.mcpserver.McpToolset
import com.intellij.mcpserver.annotations.McpDescription
import com.intellij.mcpserver.annotations.McpTool
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.adapters.kb.AcadusKbCli
import com.jetbrains.acadus.engine.kb.KnowledgeBaseException
import com.jetbrains.acadus.engine.kb.KnowledgeBasePlan
import com.jetbrains.acadus.engine.kb.KnowledgeBaseService
import com.jetbrains.acadus.ui.kb.KnowledgeBaseTab
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonPrimitive
import java.io.File

@Serializable
data class KnowledgeBaseInfo(
    val present: Boolean,
    /** Project-relative folder (with a trailing slash) or, for an external knowledge base, its absolute path. */
    val path: String,
    val external: Boolean,
    val name: String?,
    val papers: Int,
    val openProposals: Int,
    val agentsConnected: Boolean,
    val agentsNeedReconnect: Boolean,
    val mcpServerName: String,
    val acadusKbVersion: String?,
    val acadusKbProblem: String?,
    val nextSteps: List<String>
)

@Serializable
data class KnowledgeBaseSetupResult(val knowledgeBase: KnowledgeBaseInfo, val agentSteps: List<String>, val agentError: String? = null)

@Serializable
data class KnowledgeBasePlanInfo(val papers: Int, val cards: Int, val estimatedCostUsd: Double, val budgetUsd: Double)

@Serializable
data class KnowledgeBaseRunResult(val success: Boolean, val status: String?, val message: String, val newPapers: Int? = null, val costUsd: Double? = null)

@Serializable
data class KnowledgeBaseOpened(val route: String)

/** The literature knowledge base (acadus-kb), as in its actions and editor tab. */
internal class KnowledgeBaseOps(private val project: Project) {

    private val kb get() = KnowledgeBaseService.getInstance(project)

    fun status(): KnowledgeBaseInfo {
        val status = kb.status()
        val tool = kb.tool()
        val nextSteps = buildList {
            tool.problem()?.let { add(it) }
            when {
                !status.present -> add("This project has no knowledge base. acadus_kb_create starts one in ${kb.displayPath()}, acadus_kb_link points at an existing one.")
                status.agentsNeedReconnect -> add("Agents were connected for another project directory or acadus-kb version: call acadus_kb_connect_agents.")
                !status.agentsConnected -> add("Claude Code is not connected to this knowledge base yet: call acadus_kb_connect_agents.")
                else -> add("Query the knowledge base with the '${KnowledgeBaseService.SERVER_NAME}' MCP server's tools (search, get, neighbors, challenges); acadus_kb_open shows a record to the user.")
            }
            if (status.present && status.openProposals > 0) add("${status.openProposals} proposal(s) wait for the user's review: acadus_kb_open with view 'review'.")
        }
        return KnowledgeBaseInfo(
            present = status.present,
            path = kb.displayPath(status.root),
            external = status.external,
            name = status.name,
            papers = status.papers,
            openProposals = status.openProposals,
            agentsConnected = status.agentsConnected,
            agentsNeedReconnect = status.agentsNeedReconnect,
            mcpServerName = KnowledgeBaseService.SERVER_NAME,
            acadusKbVersion = tool.version,
            acadusKbProblem = tool.problem(),
            nextSteps = nextSteps
        )
    }

    fun create(indicator: ProgressIndicator?): KnowledgeBaseSetupResult = guarded {
        project.requireAcadusProject()
        kb.create(indicator)
        connect(indicator)
    }

    fun link(path: String, indicator: ProgressIndicator?): KnowledgeBaseSetupResult = guarded {
        project.requireAcadusProject()
        val folder = File(path).let { if (it.isAbsolute) it else project.resolveInProject(path) }
        kb.link(folder)
        connect(indicator)
    }

    fun connectAgents(indicator: ProgressIndicator?): KnowledgeBaseSetupResult = guarded {
        KnowledgeBaseSetupResult(status(), kb.connectAgents(indicator))
    }

    private fun connect(indicator: ProgressIndicator?): KnowledgeBaseSetupResult =
        runCatching { kb.connectAgents(indicator) }.fold(
            onSuccess = { KnowledgeBaseSetupResult(status(), it) },
            onFailure = { KnowledgeBaseSetupResult(status(), emptyList(), it.message) }
        )

    fun open(kind: String, id: String): KnowledgeBaseOpened = guarded {
        kb.requirePresent()
        kb.tool().problem()?.let { toolError(it) }
        val route = route(kind, id)
        onEdt { KnowledgeBaseTab.open(project, route) }
        KnowledgeBaseOpened(route)
    }

    fun planSync(indicator: ProgressIndicator?): KnowledgeBasePlanInfo = guarded { info(kb.planSync(indicator)) }

    fun sync(budgetUsd: Double?, indicator: ProgressIndicator?): KnowledgeBaseRunResult = guarded {
        result(kb.sync(indicator, budget(budgetUsd)))
    }

    fun planAdd(items: List<String>, indicator: ProgressIndicator?): KnowledgeBasePlanInfo = guarded {
        info(kb.planAdd(resolveItems(items), indicator))
    }

    fun add(items: List<String>, budgetUsd: Double?, indicator: ProgressIndicator?): KnowledgeBaseRunResult = guarded {
        result(kb.add(resolveItems(items), indicator, budget(budgetUsd)))
    }

    /** An agent may lower the configured budget for one run, never raise it. */
    private fun budget(requested: Double?): Double {
        val configured = kb.budget()
        return if (requested != null && requested > 0) minOf(requested, configured) else configured
    }

    private fun info(plan: KnowledgeBasePlan) = KnowledgeBasePlanInfo(plan.papers, plan.cards, plan.estimatedCostUsd, kb.budget())

    private fun result(res: AcadusKbCli.Result): KnowledgeBaseRunResult {
        val newPapers = (res.json?.get("new_papers") as? JsonArray)?.size
        val cost = res.json?.get("cost_usd")?.jsonPrimitive?.doubleOrNull
        return KnowledgeBaseRunResult(res.ok, res.status, if (res.ok) "Finished." else res.failureMessage(), newPapers, cost)
    }

    /** DOIs, arXiv ids, and URLs pass through; anything else that names a project file becomes its path. */
    private fun resolveItems(items: List<String>): List<String> {
        val cleaned = items.map { it.trim() }.filter { it.isNotEmpty() }
        if (cleaned.isEmpty()) toolError("Pass at least one DOI, arXiv id, URL, or project file (.pdf, .bib, .txt).")
        return cleaned.map { item ->
            when {
                item.startsWith("10.") || item.startsWith("http://") || item.startsWith("https://") -> item
                else -> project.resolveInProject(item).takeIf { it.exists() }?.path ?: item
            }
        }
    }

    private fun <T> guarded(block: () -> T): T = try {
        block()
    } catch (e: KnowledgeBaseException) {
        toolError(e.message ?: "The knowledge base operation failed.")
    }

    companion object {
        /** The web UI's hash route for a record or view. */
        internal fun route(kind: String, id: String): String {
            val k = kind.trim().lowercase()
            val value = id.trim()
            return when (k) {
                "", "today" -> ""
                "paper", "concept", "challenge" -> {
                    if (value.isEmpty()) toolError("Pass the $k's id.")
                    // A claim id opens its paper.
                    "$k/" + (if (k == "paper") value.substringBefore('#') else value)
                }
                "view" -> value.removePrefix("#").removePrefix("/").also {
                    if (it !in VIEWS) toolError("Unknown view '$value'. Use one of: ${VIEWS.joinToString(", ")}.")
                }
                else -> toolError("Unknown kind '$kind'. Use paper, concept, challenge, or view.")
            }
        }

        private val VIEWS = listOf("", "drop", "papers", "concepts", "challenges", "contradictions", "traverse", "ask", "review")
    }
}

class AcadusKnowledgeBaseToolset : McpToolset {

    @McpTool(name = "acadus_kb_status")
    @McpDescription(
        "Shows the project's literature knowledge base (acadus-kb): whether it exists and where, its " +
        "paper and open-proposal counts, whether Claude Code is connected to it, and the installed " +
        "acadus-kb version. Each project has its own knowledge base; to query it, use the MCP server " +
        "named in mcpServerName (tools such as search, get, neighbors, challenges), which this tool " +
        "does not duplicate."
    )
    suspend fun status(): KnowledgeBaseInfo = acadusCall { KnowledgeBaseOps(it).status() }

    @McpTool(name = "acadus_kb_create")
    @McpDescription(
        "Creates a knowledge base in the project's configured folder (acadus.knowledge-base.path, " +
        "default literature/) and connects Claude Code to it: the acadus-kb skill in .claude/skills, " +
        "its MCP server for this project only, and a CLAUDE.md section. The IDE asks the user first " +
        "unless MCP brave mode is on."
    )
    suspend fun create(): KnowledgeBaseSetupResult {
        confirmWithUser("Acadus: create a knowledge base", "An AI agent wants to create an acadus-kb knowledge base in this project.")
        return acadusTask("Acadus: creating the knowledge base") { project, indicator -> KnowledgeBaseOps(project).create(indicator) }
    }

    @McpTool(name = "acadus_kb_link")
    @McpDescription(
        "Points the project at an existing knowledge base folder (one with acadus-kb.toml), inside or " +
        "outside the project, and connects Claude Code to it. The IDE asks the user first unless MCP " +
        "brave mode is on."
    )
    suspend fun link(
        @McpDescription("The knowledge base folder: absolute, or relative to the project root.") path: String
    ): KnowledgeBaseSetupResult {
        confirmWithUser("Acadus: link a knowledge base", "An AI agent wants to link the knowledge base at $path to this project.")
        return acadusTask("Acadus: linking the knowledge base") { project, indicator -> KnowledgeBaseOps(project).link(path, indicator) }
    }

    @McpTool(name = "acadus_kb_connect_agents")
    @McpDescription(
        "Connects Claude Code in this project to its knowledge base again: refreshes the acadus-kb " +
        "skill, registers the MCP server for this project directory only, and adds the CLAUDE.md " +
        "section. Use when acadus_kb_status reports agentsNeedReconnect. New Claude Code sessions " +
        "pick it up. The IDE asks the user first unless MCP brave mode is on."
    )
    suspend fun connectAgents(): KnowledgeBaseSetupResult {
        confirmWithUser("Acadus: connect agents to the knowledge base", "An AI agent wants to register the knowledge base's MCP server with Claude Code for this project.")
        return acadusTask("Acadus: connecting agents") { project, indicator -> KnowledgeBaseOps(project).connectAgents(indicator) }
    }

    @McpTool(name = "acadus_kb_open")
    @McpDescription(
        "Shows the user a paper, concept, challenge, or view of the knowledge base in its IDE editor " +
        "tab, starting the knowledge base's web UI if needed. Use it to point the user at what an " +
        "answer rests on, or at proposals waiting for their review."
    )
    suspend fun open(
        @McpDescription("paper, concept, challenge, or view.") kind: String = "view",
        @McpDescription(
            "A paper id (a claim id opens its paper), a concept or challenge slug, or a view: empty for " +
            "Today, or drop, papers, concepts, challenges, contradictions, traverse, ask, review."
        ) id: String = ""
    ): KnowledgeBaseOpened = acadusCall { KnowledgeBaseOps(it).open(kind, id) }

    @McpTool(name = "acadus_kb_plan_sync")
    @McpDescription(
        "Estimates a knowledge base sync without running it: papers to take in, cards to compute, and " +
        "the estimated model cost in USD, next to the per-run budget from Settings. Free."
    )
    suspend fun planSync(): KnowledgeBasePlanInfo =
        acadusTask("Acadus: planning the knowledge base sync") { project, indicator -> KnowledgeBaseOps(project).planSync(indicator) }

    @McpTool(name = "acadus_kb_sync")
    @McpDescription(
        "Runs a knowledge base sync over new and stale papers (inbox, Zotero, stale cards). Spends " +
        "money on model calls, capped by the budget from Settings; call acadus_kb_plan_sync first and " +
        "tell the user the estimate. Can take many minutes. The IDE asks the user first unless MCP " +
        "brave mode is on."
    )
    suspend fun sync(
        @McpDescription("A lower cap for this run, in USD; it cannot exceed the configured budget.") budgetUsd: Double? = null
    ): KnowledgeBaseRunResult {
        confirmWithUser("Acadus: sync the knowledge base", "An AI agent wants to run an acadus-kb sync, which spends money on model calls.")
        return acadusTask("Acadus: syncing the knowledge base") { project, indicator -> KnowledgeBaseOps(project).sync(budgetUsd, indicator) }
    }

    @McpTool(name = "acadus_kb_plan_add")
    @McpDescription(
        "Estimates adding papers to the knowledge base without adding them: how many are new (likely " +
        "duplicates are skipped) and the estimated model cost in USD. Free."
    )
    suspend fun planAdd(
        @McpDescription("DOIs, arXiv ids, URLs, or project files (.pdf, .bib, or .txt with one id per line).") items: List<String>
    ): KnowledgeBasePlanInfo =
        acadusTask("Acadus: planning the addition") { project, indicator -> KnowledgeBaseOps(project).planAdd(items, indicator) }

    @McpTool(name = "acadus_kb_add")
    @McpDescription(
        "Adds papers to the knowledge base and runs the pipeline for them; items that likely duplicate " +
        "a paper already there are skipped. Spends money on model calls, capped by the budget from " +
        "Settings; call acadus_kb_plan_add first. The IDE asks the user first unless MCP brave mode is on."
    )
    suspend fun add(
        @McpDescription("DOIs, arXiv ids, URLs, or project files (.pdf, .bib, or .txt with one id per line).") items: List<String>,
        @McpDescription("A lower cap for this run, in USD; it cannot exceed the configured budget.") budgetUsd: Double? = null
    ): KnowledgeBaseRunResult {
        confirmWithUser("Acadus: add papers to the knowledge base", "An AI agent wants to add ${items.size} item(s) to the knowledge base, which spends money on model calls.")
        return acadusTask("Acadus: adding papers") { project, indicator -> KnowledgeBaseOps(project).add(items, budgetUsd, indicator) }
    }
}
