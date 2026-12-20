package com.jetbrains.acadus.mcp

import com.intellij.mcpserver.McpToolset
import com.intellij.mcpserver.annotations.McpDescription
import com.intellij.mcpserver.annotations.McpTool
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.adapters.kb.AcadusKbCli
import com.jetbrains.acadus.adapters.kb.KbServers
import com.jetbrains.acadus.engine.kb.KbConnectionKind
import com.jetbrains.acadus.engine.kb.KnowledgeBaseException
import com.jetbrains.acadus.engine.kb.KnowledgeBasePlan
import com.jetbrains.acadus.engine.kb.KnowledgeBaseService
import com.jetbrains.acadus.settings.KbServerCredentials
import com.jetbrains.acadus.settings.KbServerSettings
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
    val nextSteps: List<String>,
    /** How the project reaches its knowledge base: folder, command, or server. */
    val connection: String = "folder",
    /** The folder, the command and the knowledge base's path in it, or the hosted address. */
    val connectionDetail: String = "",
    /** The shared knowledge bases this project's personal knowledge base subscribes to. */
    val upstreams: List<KnowledgeBaseUpstreamInfo> = emptyList(),
    /** The org server the project signs in to, when one is set. Never includes the token. */
    val server: KnowledgeBaseServerInfo? = null,
    /** Whether the installed acadus-kb has `contribute` (null when there is nothing to contribute to). */
    val canContribute: Boolean? = null
)

@Serializable
data class KnowledgeBaseUpstreamInfo(
    val name: String,
    /** The hosted knowledge base's address, or the local folder an upstream reads. */
    val source: String,
    val hosted: Boolean,
    val tokenEnv: String?,
    val pulledAt: String?,
    val stale: Boolean,
    val staleReason: String?,
    val papers: Int?,
    val concepts: Int?
)

@Serializable
data class KnowledgeBaseServerInfo(
    val url: String,
    /** A token is stored for this server. */
    val signedIn: Boolean,
    /** The server answered 401 to the stored token (expired or revoked); the token is kept until replaced. */
    val tokenRejected: Boolean,
    val account: String?,
    /** The hosted knowledge base of a server connection. */
    val slug: String?,
    /** The hosted knowledge base's MCP endpoint, for agents that connect to it directly. */
    val mcpUrl: String?
)

@Serializable
data class KnowledgeBasePullUpstream(val name: String, val status: String, val reason: String? = null, val papers: Int? = null, val concepts: Int? = null)

@Serializable
data class KnowledgeBasePullResult(val success: Boolean, val message: String, val upstreams: List<KnowledgeBasePullUpstream>)

@Serializable
data class KnowledgeBaseContributeResult(val success: Boolean, val supported: Boolean, val message: String)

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
        val problem = kb.toolProblem()
        val server = serverInfo(status.connection.serverSlug.ifEmpty { null })
        val upstreams = status.upstreams.map { st ->
            val hosted = st.upstream.url != null
            KnowledgeBaseUpstreamInfo(st.upstream.name, st.upstream.source, hosted, st.upstream.tokenEnv, st.pulledAt, st.stale, st.staleReason, st.papers, st.concepts)
        }
        val nextSteps = buildList {
            problem?.let { add(it) }
            when {
                !status.present && status.connection.kind != KbConnectionKind.FOLDER ->
                    add("The ${status.connection.kind.id} connection is not complete: the user fills it in under Settings > Tools > Acadus > Literature Knowledge Base.")
                !status.present -> add("This project has no knowledge base. acadus_kb_create starts one in ${kb.displayPath()}, acadus_kb_link points at an existing one.")
                status.agentsNeedReconnect -> add("Agents were connected for another project directory or acadus-kb version: call acadus_kb_connect_agents.")
                !status.agentsConnected -> add("Claude Code is not connected to this knowledge base yet: call acadus_kb_connect_agents.")
                status.connection.kind == KbConnectionKind.SERVER ->
                    add("Query the hosted knowledge base with the '${KnowledgeBaseService.SERVER_NAME}' MCP server's tools; acadus_kb_open shows a record to the user.")
                else -> add("Query the knowledge base with the '${KnowledgeBaseService.SERVER_NAME}' MCP server's tools (search, get, neighbors, challenges); acadus_kb_open shows a record to the user.")
            }
            if (status.present && status.openProposals > 0) add("${status.openProposals} proposal(s) wait for the user's review: acadus_kb_open with view 'review'.")
            if (server?.tokenRejected == true) add("The server rejected the stored access token (expired or revoked). The user creates a new one on the server's My tokens page and enters it in Settings > Tools > Acadus > Literature Knowledge Base.")
            else if (upstreams.any { it.hosted } && server?.signedIn == false) add("The project subscribes to shared knowledge bases but no access token is stored for the server: the user signs in under Settings.")
            val unpulled = upstreams.filter { it.pulledAt == null }
            if (unpulled.isNotEmpty()) add("${unpulled.joinToString { it.name }} ${if (unpulled.size == 1) "has" else "have"} not been pulled yet: call acadus_kb_pull.")
            upstreams.filter { it.stale }.forEach { add("Subscription '${it.name}' is stale (${it.staleReason ?: "the last pull could not reach it"}); its mirror is still readable. acadus_kb_pull retries it.") }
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
            acadusKbProblem = problem,
            nextSteps = nextSteps,
            connection = status.connection.kind.id,
            connectionDetail = status.location,
            upstreams = upstreams,
            server = server,
            canContribute = if (upstreams.isNotEmpty() && problem == null) kb.contributeSupported() else null
        )
    }

    /** The server section of the status: the address, whether a token is stored and accepted. No token is read out. */
    private fun serverInfo(slug: String?): KnowledgeBaseServerInfo? {
        val url = kb.serverUrl() ?: return null
        val entry = KbServerSettings.entry(url)
        return KnowledgeBaseServerInfo(
            url = url,
            signedIn = KbServerCredentials.resolvePat(url) != null,
            tokenRejected = entry?.rejected == true,
            account = entry?.email?.ifBlank { null },
            slug = slug,
            mcpUrl = slug?.let { KbServers.kbUrl(url, it) + "/mcp" }
        )
    }

    fun pull(name: String?, indicator: ProgressIndicator?): KnowledgeBasePullResult = guarded {
        val (res, pulls) = kb.pull(name?.trim()?.ifEmpty { null }, indicator)
        val upstreams = pulls.map { KnowledgeBasePullUpstream(it.name, it.status, it.reason, it.papers, it.concepts) }
        val failed = pulls.filter { it.status == "failed" || it.status == "offline" || it.status == "stale" }
        val message = when {
            res.ok -> "Pulled ${pulls.size} subscription(s)."
            failed.isNotEmpty() -> failed.joinToString("; ") { "${it.name}: ${it.status}" + (it.reason?.let { r -> " (${r})" } ?: "") }
            else -> res.failureMessage()
        }
        KnowledgeBasePullResult(res.ok, message, upstreams)
    }

    fun contribute(kind: String, id: String, upstream: String, teamNotes: Boolean, indicator: ProgressIndicator?): KnowledgeBaseContributeResult = guarded {
        if (kb.tool().problem(true) == null && !kb.contributeSupported()) {
            return@guarded KnowledgeBaseContributeResult(false, false, kb.contributeUnsupportedMessage())
        }
        val res = kb.contribute(kind.trim().lowercase(), id.trim(), upstream.trim(), teamNotes, indicator)
        KnowledgeBaseContributeResult(res.ok, true, if (res.ok) (res.string("message") ?: "Contributed. The shared knowledge base's maintainers review it.") else res.failureMessage())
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

    fun open(kind: String, id: String, subscription: String = ""): KnowledgeBaseOpened = guarded {
        val route = route(kind, id)
        val hosted = subscription.trim().takeIf { it.isNotEmpty() }?.let { name ->
            kb.hostedKbs().firstOrNull { it.name == name || it.slug == name }
                ?: toolError("No hosted knowledge base '$name'. acadus_kb_status lists the subscriptions.")
        }
        // A hosted knowledge base is the server's page: no local folder and no acadus-kb run are involved.
        if (hosted == null && kb.connection().kind != KbConnectionKind.SERVER) {
            kb.requirePresent()
            kb.toolProblem()?.let { toolError(it) }
        } else if (!kb.isPresent() && hosted == null) toolError("The server connection is not set up. The user fills it in under Settings.")
        onEdt { KnowledgeBaseTab.open(project, route, hosted) }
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
        "Shows the project's literature knowledge base (acadus-kb): whether it exists and where, how it " +
        "is reached (connection: folder, command, or server), its paper and open-proposal counts, " +
        "whether Claude Code is connected to it, the installed acadus-kb version, the shared knowledge " +
        "bases it subscribes to (upstreams, with when each was pulled and whether it is stale), and the " +
        "org server the project signs in to (never its access token). Each project has its own personal " +
        "knowledge base; to query it, use the MCP server named in mcpServerName (tools such as search, " +
        "get, neighbors, challenges), which this tool does not duplicate."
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
        "tab, starting the knowledge base's web UI if needed (a hosted knowledge base opens the " +
        "server's own page). Use it to point the user at what an answer rests on, or at proposals " +
        "waiting for their review."
    )
    suspend fun open(
        @McpDescription("paper, concept, challenge, or view.") kind: String = "view",
        @McpDescription(
            "A paper id (a claim id opens its paper), a concept or challenge slug, or a view: empty for " +
            "Today, or drop, papers, concepts, challenges, contradictions, traverse, ask, review."
        ) id: String = "",
        @McpDescription(
            "The name of a subscribed shared knowledge base (from acadus_kb_status upstreams) to show " +
            "instead of the project's own. Empty shows the project's own."
        ) subscription: String = ""
    ): KnowledgeBaseOpened = acadusCall { KnowledgeBaseOps(it).open(kind, id, subscription) }

    @McpTool(name = "acadus_kb_pull")
    @McpDescription(
        "Fetches the latest snapshot of the shared knowledge bases the project's personal knowledge " +
        "base subscribes to (acadus-kb pull), so searches read their current records. Free: no model " +
        "calls. The access token travels to the process in its environment. A subscription whose token " +
        "was refused is reported as stale and stays readable. The IDE asks the user first unless MCP " +
        "brave mode is on."
    )
    suspend fun pull(
        @McpDescription("One subscription's name (acadus_kb_status lists them); empty pulls every subscription.") name: String = ""
    ): KnowledgeBasePullResult {
        confirmWithUser("Acadus: pull shared knowledge bases", "An AI agent wants to fetch the latest snapshot of the shared knowledge bases this project subscribes to.")
        return acadusTask("Acadus: pulling shared knowledge bases") { project, indicator -> KnowledgeBaseOps(project).pull(name, indicator) }
    }

    @McpTool(name = "acadus_kb_contribute")
    @McpDescription(
        "Contributes a paper or a concept of the project's personal knowledge base to a subscribed " +
        "shared knowledge base (acadus-kb contribute), where its maintainers review it. Personal " +
        "reading state and notes stay out unless teamNotes is set. When the installed acadus-kb has no " +
        "contribute command the result says so and nothing is sent. The IDE asks the user first unless " +
        "MCP brave mode is on."
    )
    suspend fun contribute(
        @McpDescription("paper or concept.") kind: String,
        @McpDescription("The paper id or the concept slug in the personal knowledge base.") id: String,
        @McpDescription("The subscription to contribute to (a name from acadus_kb_status upstreams).") upstream: String,
        @McpDescription("For a paper: also send its notes as team notes. Default false.") teamNotes: Boolean = false
    ): KnowledgeBaseContributeResult {
        confirmWithUser("Acadus: contribute to a shared knowledge base", "An AI agent wants to contribute the $kind '$id' to the shared knowledge base '$upstream'.")
        return acadusTask("Acadus: contributing to a shared knowledge base") { project, indicator ->
            KnowledgeBaseOps(project).contribute(kind, id, upstream, teamNotes, indicator)
        }
    }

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
