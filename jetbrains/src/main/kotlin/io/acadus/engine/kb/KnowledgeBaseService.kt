package io.acadus.engine.kb

import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.WriteAction
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.components.serviceIfCreated
import com.intellij.openapi.module.ModuleUtilCore
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.intellij.openapi.roots.ModuleRootModificationUtil
import com.intellij.openapi.roots.ProjectFileIndex
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VfsUtil
import io.acadus.adapters.kb.AcadusKbCli
import io.acadus.adapters.kb.CiteCheckReport
import io.acadus.adapters.kb.SubmissionReport
import io.acadus.adapters.kb.SubmissionVenues
import io.acadus.adapters.kb.KbServerKb
import io.acadus.adapters.kb.KbServers
import io.acadus.adapters.kb.KbWebServer
import io.acadus.adapters.kb.KbWebServerRegistry
import io.acadus.engine.AcadusEvents
import io.acadus.settings.AcadusConfig
import io.acadus.settings.AcadusProjectSettings
import io.acadus.settings.AcadusSettings
import io.acadus.settings.KbServerCredentials
import io.acadus.settings.KbServerSettings
import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.CapturingProcessHandler
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/** Where this project's knowledge base is, and what state it is in. Cheap: no process runs. */
data class KnowledgeBaseStatus(
    val root: File,
    /** Project-relative path for an in-project knowledge base, null for an external one. */
    val relativePath: String?,
    val present: Boolean,
    val name: String?,
    val papers: Int,
    val openProposals: Int,
    val agentsConnected: Boolean,
    /** Agents were connected, but for another project directory or another acadus-kb version. */
    val agentsNeedReconnect: Boolean,
    val connection: KbConnection = KbConnection(),
    /** Where the knowledge base is, for display: the folder, the command, or the hosted address. */
    val location: String = "",
    /** The personal knowledge base's subscriptions, with what the last pull left behind. */
    val upstreams: List<KbUpstreamState> = emptyList()
) {
    val external: Boolean get() = relativePath == null
}

/** One subscription and the state of its mirror, read from the files acadus-kb leaves in `.acadus-kb/upstreams/`. */
data class KbUpstreamState(
    val upstream: KbUpstream,
    val pulledAt: String?,
    val stale: Boolean,
    val staleReason: String?,
    val papers: Int?,
    val concepts: Int?
)

/** A hosted knowledge base the plugin can open: the server's address, the slug, and the name to show. */
data class HostedKb(val server: String, val slug: String, val name: String) {
    val url: String get() = KbServers.kbUrl(server, slug)
}

/** What `acadus-kb pull` said about one upstream. */
data class UpstreamPull(val name: String, val status: String, val reason: String?, val papers: Int?, val concepts: Int?)

/**
 * The installed acadus-kb, or why it cannot be used. [prefix] is the command that reaches it
 * when it runs in a container or on another host (empty for a local install).
 */
data class KnowledgeBaseTool(val executable: String?, val version: String?, val prefix: List<String> = emptyList()) {

    /**
     * Whether this version is recent enough. A project that uses one local knowledge base needs
     * [AcadusKbCli.MIN_VERSION]; one that connects to a server or subscribes to shared knowledge
     * bases needs [AcadusKbCli.MIN_VERSION_SERVER] (`serverFeatures`).
     */
    fun usable(serverFeatures: Boolean = false): Boolean =
        executable != null && version != null && AcadusKbCli.isAtLeast(version, minimum(serverFeatures))

    val usable: Boolean get() = usable(false)

    fun problem(serverFeatures: Boolean = false): String? = when {
        executable == null -> "acadus-kb is not installed. Install it with `${AcadusKbCli.INSTALL_COMMAND}`, " +
            "or set its path in Settings > Tools > Acadus."
        version == null -> "acadus-kb at ${(prefix + executable).joinToString(" ")} does not run (`acadus-kb --version` failed)."
        !usable(serverFeatures) && serverFeatures ->
            "acadus-kb $version is too old for a server connection or subscriptions; they need ${AcadusKbCli.MIN_VERSION_SERVER} or later. " +
                "Upgrade with `uv tool upgrade acadus-kb`."
        !usable(serverFeatures) -> "acadus-kb $version is too old; Acadus needs ${AcadusKbCli.MIN_VERSION} or later. Upgrade with `uv tool upgrade acadus-kb`."
        else -> null
    }

    private fun minimum(serverFeatures: Boolean) = if (serverFeatures) AcadusKbCli.MIN_VERSION_SERVER else AcadusKbCli.MIN_VERSION
}

/** What a sync or an add would do, from acadus-kb's own `--plan`. */
data class KnowledgeBasePlan(val papers: Int, val cards: Int, val estimatedCostUsd: Double, val raw: JsonObject?)

class KnowledgeBaseException(message: String) : Exception(message)

/**
 * This project's acadus-kb knowledge base: one personal knowledge base, reached as a local
 * folder, through a command prefix, or as a hosted knowledge base on an org server, plus the
 * shared knowledge bases it subscribes to (`[[upstreams]]` in its `acadus-kb.toml`). Resolves
 * where it lives, runs the CLI against it with an explicit `--kb`, and holds this project's
 * lease on the shared web server, released when the project closes. Nothing here runs unless a
 * feature asks for it, and a project with no server configured behaves as it did before servers.
 */
@Service(Service.Level.PROJECT)
class KnowledgeBaseService(private val project: Project) : Disposable {

    /** [KbWebServerRegistry.key] of the server this project holds a lease on. */
    @Volatile
    private var leasedKey: String? = null

    // --- Location and status -------------------------------------------------------------

    fun baseDir(): File = File(project.basePath ?: throw KnowledgeBaseException("This project has no base directory on disk."))

    /** The external path a user linked wins; otherwise acadus.knowledge-base.path under the project. */
    fun root(): File {
        val external = AcadusProjectSettings.getInstance(project).state.knowledgeBaseExternalPath.trim()
        if (external.isNotEmpty()) return File(external).absoluteFile
        val configured = AcadusConfig.getInstance(project).knowledgeBasePath()
        val file = File(configured)
        return (if (file.isAbsolute) file else File(baseDir(), configured)).absoluteFile
    }

    /** How this project reaches its knowledge base; a folder unless the project settings say otherwise. */
    fun connection(): KbConnection {
        val settings = AcadusProjectSettings.getInstance(project).state
        return KbConnection(
            kind = KbConnectionKind.of(settings.knowledgeBaseConnection),
            commandPrefix = KbConnection.parsePrefix(settings.knowledgeBaseCommand),
            remoteRoot = settings.knowledgeBaseRemoteRoot.trim(),
            serverUrl = KbServers.normalize(settings.knowledgeBaseServerUrl).orEmpty(),
            serverSlug = settings.knowledgeBaseServerSlug.trim()
        )
    }

    /** The org server this project signs in to, if one is set. */
    fun serverUrl(): String? = KbServers.normalize(AcadusProjectSettings.getInstance(project).state.knowledgeBaseServerUrl)

    /** A local folder or not: only then are there files here to read, watch, or edit. */
    private fun isFolder(): Boolean = connection().kind == KbConnectionKind.FOLDER

    fun isPresent(): Boolean {
        val connection = connection()
        return when (connection.kind) {
            KbConnectionKind.FOLDER -> File(root(), CONFIG_FILE).isFile
            // Not probed: a process per status call would not be cheap. `probe()` asks the CLI.
            else -> connection.configured
        }
    }

    fun status(): KnowledgeBaseStatus {
        val connection = connection()
        val settings = AcadusProjectSettings.getInstance(project).state
        val connectedPath = settings.knowledgeBaseAgentsConnectedPath
        if (connection.kind != KbConnectionKind.FOLDER) {
            val present = connection.configured
            val connected = present && connectedPath.isNotEmpty()
            return KnowledgeBaseStatus(
                root = File(connection.describe()), relativePath = null, present = present,
                name = if (connection.kind == KbConnectionKind.SERVER && present) connection.serverSlug else null,
                papers = 0, openProposals = 0, agentsConnected = connected, agentsNeedReconnect = false,
                connection = connection, location = connection.describe()
            )
        }
        val root = root()
        val present = File(root, CONFIG_FILE).isFile
        val connected = present && connectedPath.isNotEmpty()
        val stale = connected && (connectedPath != baseDir().path ||
            (cachedTool()?.version?.let { it != settings.knowledgeBaseAgentsConnectedVersion } ?: false))
        return KnowledgeBaseStatus(
            root = root,
            relativePath = relativeToProject(root),
            present = present,
            name = if (present) kbName(root) else null,
            papers = if (present) countMarkdown(File(root, "papers")) else 0,
            openProposals = if (present) File(root, "proposals/open").listFiles()?.count { it.isFile && !it.name.startsWith(".") } ?: 0 else 0,
            agentsConnected = connected && !stale,
            agentsNeedReconnect = stale,
            connection = connection,
            location = displayPath(root),
            upstreams = if (present) upstreamStates(root) else emptyList()
        )
    }

    /**
     * The installed acadus-kb; runs `--version` once per executable per IDE session. For a
     * command connection it is the CLI the command reaches (`docker exec -i NAME acadus-kb`),
     * which the IDE cannot locate, so it is addressed by its plain name.
     */
    fun tool(): KnowledgeBaseTool {
        val connection = connection()
        if (connection.kind == KbConnectionKind.COMMAND) {
            val prefix = connection.commandPrefix
            if (prefix.isEmpty()) return KnowledgeBaseTool(null, null)
            val exe = AcadusKbCli.REMOTE_EXECUTABLE
            return versions.getOrPut(toolKey(prefix, exe)) { KnowledgeBaseTool(exe, AcadusKbCli.version(exe, prefix), prefix) }
        }
        val exe = AcadusKbCli.resolveExecutable(AcadusSettings.getInstance().state.acadusKbExecutablePath)
            ?: return KnowledgeBaseTool(null, null)
        return versions.getOrPut(toolKey(emptyList(), exe)) { KnowledgeBaseTool(exe, AcadusKbCli.version(exe)) }
    }

    private fun cachedTool(): KnowledgeBaseTool? {
        val exe = AcadusKbCli.resolveExecutable(AcadusSettings.getInstance().state.acadusKbExecutablePath) ?: return null
        return versions[toolKey(emptyList(), exe)]
    }

    /**
     * Whether this project uses what only acadus-kb 2.0.0 has: a server connection, or a personal
     * knowledge base that subscribes to others. Everything else works with [AcadusKbCli.MIN_VERSION].
     */
    fun needsServerFeatures(): Boolean = when (connection().kind) {
        KbConnectionKind.SERVER -> true
        KbConnectionKind.COMMAND -> false
        KbConnectionKind.FOLDER -> upstreams().isNotEmpty()
    }

    /** Why the installed acadus-kb cannot serve this project, or null. */
    fun toolProblem(): String? = tool().problem(needsServerFeatures())

    /** The executable, after checking its version against what this project needs (or [serverFeatures] when true). */
    fun requireTool(serverFeatures: Boolean = needsServerFeatures()): String {
        val tool = tool()
        tool.problem(serverFeatures)?.let { throw KnowledgeBaseException(it) }
        return tool.executable!!
    }

    fun requirePresent(): File {
        if (!isFolder()) throw KnowledgeBaseException(notAFolder())
        val root = root()
        if (!File(root, CONFIG_FILE).isFile) {
            throw KnowledgeBaseException("This project has no knowledge base at ${displayPath(root)}. Set one up first.")
        }
        return root
    }

    private fun notAFolder(): String = when (connection().kind) {
        KbConnectionKind.SERVER -> "This project's knowledge base is hosted on a server, so it has no local folder. " +
            "Use the hosted web UI (Open Knowledge Base) or switch the connection to a local folder in Settings."
        else -> "This project reaches its knowledge base through a command, so it has no local folder here."
    }

    fun displayPath(root: File = root()): String {
        val connection = connection()
        if (connection.kind != KbConnectionKind.FOLDER) return connection.describe()
        return relativeToProject(root)?.let { "$it/" } ?: root.path
    }

    // --- Subscriptions -------------------------------------------------------------------

    /** The `[[upstreams]]` of this project's personal knowledge base folder; empty for any other connection. */
    fun upstreams(): List<KbUpstream> {
        if (!isFolder()) return emptyList()
        val toml = File(root(), CONFIG_FILE)
        if (!toml.isFile) return emptyList()
        return runCatching { KbUpstreams.parse(toml.readText()) }.getOrDefault(emptyList())
    }

    /** The upstreams that point at a hosted knowledge base on [server]. */
    fun subscriptionsOn(server: String): List<KbUpstream> =
        upstreams().filter { up -> up.url?.let { KbServers.split(it)?.first == server } == true }

    private fun upstreamStates(root: File): List<KbUpstreamState> {
        val json = Json { ignoreUnknownKeys = true }
        return runCatching { KbUpstreams.parse(File(root, CONFIG_FILE).readText()) }.getOrDefault(emptyList()).map { up ->
            val meta = runCatching { json.parseToJsonElement(File(root, ".acadus-kb/upstreams/${up.name}.json").readText()).jsonObject }.getOrNull()
            val stale = meta?.get("stale")
            val staleObject = stale as? JsonObject
            KbUpstreamState(
                upstream = up,
                pulledAt = (meta?.get("pulled_at") as? kotlinx.serialization.json.JsonPrimitive)?.contentOrNull,
                stale = staleObject != null || (stale as? kotlinx.serialization.json.JsonPrimitive)?.contentOrNull == "true",
                staleReason = (staleObject?.get("reason") as? kotlinx.serialization.json.JsonPrimitive)?.contentOrNull,
                papers = (meta?.get("papers") as? kotlinx.serialization.json.JsonPrimitive)?.intOrNull,
                concepts = (meta?.get("concepts") as? kotlinx.serialization.json.JsonPrimitive)?.intOrNull
            )
        }
    }

    /**
     * Subscribes the personal knowledge base to the hosted knowledge bases [kbs] of [server]:
     * appends an `[[upstreams]]` entry for each (name from the slug, `url`, and a `token_env`
     * derived from the server's address), then lets `acadus-kb upstreams` parse the file and puts
     * the original text back if acadus-kb refuses it. Returns the entries it added; a knowledge
     * base already subscribed is left alone. Needs acadus-kb 2.0.0 and a local folder.
     */
    fun subscribe(server: String, kbs: List<KbServerKb>, indicator: ProgressIndicator? = null): List<KbUpstream> {
        val exe = requireTool(serverFeatures = true)
        val root = requirePresent()
        KbServers.problem(server)?.let { throw KnowledgeBaseException(it) }
        val file = File(root, CONFIG_FILE)
        val original = file.readText()
        val existing = KbUpstreams.parse(original)
        val taken = existing.map { it.name }.toMutableSet()
        val added = mutableListOf<KbUpstream>()
        var text = original
        for (kb in kbs) {
            val url = KbServers.kbUrl(server, kb.slug)
            if (existing.any { it.url == url }) continue
            val up = KbUpstream(KbUpstreams.nameFor(kb.slug, taken), url = url, tokenEnv = KbServers.tokenEnv(server))
            taken += up.name
            text = KbUpstreams.add(text, up)
            added += up
        }
        if (added.isEmpty()) return added
        writeChecked(root, exe, original, text, indicator)
        return added
    }

    /** Removes the subscriptions named [names] (their mirrors are deleted by the next `pull`). */
    fun unsubscribe(names: List<String>, indicator: ProgressIndicator? = null) {
        val exe = requireTool(serverFeatures = true)
        val root = requirePresent()
        val file = File(root, CONFIG_FILE)
        val original = file.readText()
        val text = names.fold(original) { acc, name -> KbUpstreams.remove(acc, name) }
        if (text == original) return
        writeChecked(root, exe, original, text, indicator)
    }

    /** Writes [text] to `acadus-kb.toml` and has acadus-kb read it back; a refusal restores [original]. */
    private fun writeChecked(root: File, exe: String, original: String, text: String, indicator: ProgressIndicator?) {
        val file = File(root, CONFIG_FILE)
        file.writeText(text)
        val res = runCatching { AcadusKbCli.run(AcadusKbCli.command(exe, root, listOf("upstreams"), root), SETUP_TIMEOUT_MS, indicator) }
        if (res.getOrNull()?.ok != true) {
            file.writeText(original)
            refresh(file)
            val why = res.exceptionOrNull()?.message ?: res.getOrNull()?.failureMessage() ?: "unknown error"
            throw KnowledgeBaseException("acadus-kb did not accept the change to $CONFIG_FILE, so it was undone: $why")
        }
        refresh(file)
    }

    /**
     * The access tokens the upstreams need, as `token_env` name to token. Only the upstreams on a
     * server the user signed in to get one, and only where a token may travel (https, or http to
     * the local machine). The result goes to a child process's environment, never to its arguments.
     */
    fun tokenEnvironment(upstreams: List<KbUpstream> = upstreams()): Map<String, String> {
        val env = linkedMapOf<String, String>()
        for (up in upstreams) {
            val name = up.tokenEnv ?: continue
            val server = up.url?.let { KbServers.split(it)?.first } ?: continue
            if (KbServerSettings.entry(server) == null || !KbServers.mayCarryToken(server)) continue
            KbServerCredentials.resolvePat(server)?.let { env[name] = it }
        }
        return env
    }

    // --- Hosted knowledge bases ----------------------------------------------------------

    /** The hosted knowledge base of a server connection, or null for any other connection. */
    fun defaultHosted(): HostedKb? {
        val connection = connection()
        val url = connection.hostedUrl ?: return null
        return HostedKb(connection.serverUrl, connection.serverSlug, connection.serverSlug).takeIf { url.isNotEmpty() }
    }

    /** Every hosted knowledge base this project can open: its own, if hosted, and the subscribed ones. */
    fun hostedKbs(): List<HostedKb> {
        val out = linkedMapOf<String, HostedKb>()
        defaultHosted()?.let { out[it.url] = it }
        for (up in upstreams()) {
            val (server, slug) = up.url?.let { KbServers.split(it) } ?: continue
            out.putIfAbsent(up.url!!.trimEnd('/'), HostedKb(server, slug, up.name))
        }
        return out.values.toList()
    }

    /**
     * What the editor needs to show [kb]: the token, after `/api/me` confirmed that the server
     * accepts it. A 401 flags the server in the settings and says so. Blocking.
     */
    fun hostedAccess(kb: HostedKb): String {
        if (!KbServers.mayCarryToken(kb.server)) throw KnowledgeBaseException(KbServers.problem(kb.server) ?: "This server address cannot be used.")
        val pat = KbServerSession.requirePat(kb.server)
        when (val res = KbServerSession.verify(kb.server, pat)) {
            is io.acadus.adapters.kb.KbServerResult.Ok ->
                if (res.value.kbs.none { it.slug == kb.slug }) {
                    throw KnowledgeBaseException("Your token cannot read '${kb.slug}' on ${kb.server}. Ask its maintainers for access, or use a token that is not limited to another knowledge base.")
                }
            else -> throw KnowledgeBaseException(res.problem() ?: "The server did not answer.")
        }
        return pat
    }

    /** Asks the CLI whether the knowledge base answers: `kind show` over the command connection. */
    fun probe(indicator: ProgressIndicator? = null): AcadusKbCli.Result {
        val exe = requireTool()
        return AcadusKbCli.run(cli(exe, listOf("kind", "show"), withTokens = false), PLAN_TIMEOUT_MS, indicator)
    }

    // --- Pull and contribute -------------------------------------------------------------

    /**
     * `acadus-kb pull [name]`: fetches each upstream's snapshot into the local mirror. The
     * access tokens travel in the environment of that one process. A 401 flags the server in
     * the settings; a pull that succeeds clears the flag. Returns what happened per upstream.
     */
    fun pull(name: String? = null, indicator: ProgressIndicator? = null): Pair<AcadusKbCli.Result, List<UpstreamPull>> {
        val exe = requireTool(serverFeatures = true)
        val ups = upstreams()
        if (isFolder() && ups.isEmpty()) {
            throw KnowledgeBaseException("This knowledge base has no subscriptions. Subscribe to shared knowledge bases in Settings > Tools > Acadus > Literature Knowledge Base.")
        }
        val targets = if (name == null) ups else ups.filter { it.name == name }
        if (isFolder() && targets.isEmpty()) throw KnowledgeBaseException("No subscription named '$name'. Subscribed: ${ups.joinToString { it.name }}.")
        for (up in targets) {
            val server = up.url?.let { KbServers.split(it)?.first } ?: continue
            if (up.tokenEnv != null && KbServerSettings.entry(server) == null) {
                throw KnowledgeBaseException("You are not signed in to $server, which '${up.name}' comes from. Sign in under Settings > Tools > Acadus > Literature Knowledge Base.")
            }
        }
        val res = AcadusKbCli.run(cli(exe, listOf("pull") + listOfNotNull(name), withTokens = true), PULL_TIMEOUT_MS, indicator)
        val pulls = parsePulls(res)
        recordPullOutcome(ups, pulls)
        if (isFolder()) refresh(root())
        return res to pulls
    }

    /** The upstream entries of a `pull` result. */
    internal fun parsePulls(res: AcadusKbCli.Result): List<UpstreamPull> =
        (res.json?.get("upstreams") as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }.map { o ->
            fun str(key: String) = (o[key] as? kotlinx.serialization.json.JsonPrimitive)?.contentOrNull
            fun int(key: String) = (o[key] as? kotlinx.serialization.json.JsonPrimitive)?.intOrNull
            UpstreamPull(str("name").orEmpty(), str("status").orEmpty(), str("reason"), int("papers"), int("concepts"))
        }

    /** A 401 in a pull flags the server whose upstream it was; a pull that went through clears the flag. */
    private fun recordPullOutcome(ups: List<KbUpstream>, pulls: List<UpstreamPull>) {
        for (pull in pulls) {
            val server = ups.firstOrNull { it.name == pull.name }?.url?.let { KbServers.split(it)?.first } ?: continue
            when {
                pull.status == "stale" && pull.reason?.contains("answered 401") == true -> KbServerSettings.markRejected(server)
                pull.status != "stale" && pull.status != "failed" && pull.status != "offline" ->
                    KbServerSettings.entry(server)?.takeIf { it.rejected }?.let { it.rejected = false }
            }
        }
    }

    /** Whether the installed acadus-kb has `contribute`; probed once per executable per IDE session. */
    fun contributeSupported(): Boolean {
        val tool = tool()
        val exe = tool.executable ?: return false
        return contribute.getOrPut(toolKey(tool.prefix, exe)) { AcadusKbCli.hasCommand(exe, "contribute", tool.prefix) }
    }

    /** What to tell the user when the installed acadus-kb has no `contribute` command. */
    fun contributeUnsupportedMessage(): String =
        "The installed acadus-kb${tool().version?.let { " $it" } ?: ""} does not have the `contribute` command yet, so nothing was sent. " +
            "Upgrade with `uv tool upgrade acadus-kb` once a release that has it is out."

    /**
     * `acadus-kb contribute <kind> <id> --to <upstream>`: sends a paper or a concept to a shared
     * knowledge base, where its maintainers review it. Personal state is left out by acadus-kb
     * unless [teamNotes] asks for the paper's notes to go as team notes.
     */
    fun contribute(kind: String, id: String, upstream: String, teamNotes: Boolean, indicator: ProgressIndicator? = null): AcadusKbCli.Result {
        val exe = requireTool(serverFeatures = true)
        if (!contributeSupported()) throw KnowledgeBaseException(contributeUnsupportedMessage())
        if (kind != "paper" && kind != "concept") throw KnowledgeBaseException("Contribute a 'paper' or a 'concept', not '$kind'.")
        if (id.isBlank()) throw KnowledgeBaseException("Pass the id of the $kind to contribute.")
        val ups = upstreams()
        if (isFolder() && ups.none { it.name == upstream }) {
            throw KnowledgeBaseException("This knowledge base does not subscribe to '$upstream'. Subscribed: ${ups.joinToString { it.name }.ifEmpty { "none" }}.")
        }
        val args = mutableListOf("contribute", kind, id, "--to", upstream)
        if (teamNotes && kind == "paper") args += "--team-notes"
        val res = AcadusKbCli.run(cli(exe, args, withTokens = true), PLAN_TIMEOUT_MS, indicator)
        val server = ups.firstOrNull { it.name == upstream }?.url?.let { KbServers.split(it)?.first }
        if (server != null && res.failureMessage().contains("401")) KbServerSettings.markRejected(server)
        return res
    }

    // --- Ideation results ----------------------------------------------------------------

    /** Whether this project's knowledge base is a local folder, the only connection a run export can reach (the CLI reads the file from this machine). */
    fun canRecordResults(): Boolean = isFolder()

    /** Why a result cannot be recorded for this connection, or null when it can. */
    fun recordResultProblem(): String? = when {
        !isFolder() -> "This project's knowledge base is reached by a ${connection().kind.id} connection, and recording a result reads the run export from this machine, " +
            "so it needs a local folder. Run `acadus-kb ideation result add --run <export>` where the knowledge base lives, or switch to a local folder in Settings."
        else -> tool().problem(false) ?: if (!ideationSupported()) {
            "The installed acadus-kb${tool().version?.let { " $it" } ?: ""} has no `ideation` command. Upgrade it with `uv tool upgrade acadus-kb`, " +
                "then run `acadus-kb extensions enable ideation` in the knowledge base."
        } else null
    }

    /** Whether the installed acadus-kb has `ideation`; probed once per executable per IDE session. */
    private fun ideationSupported(): Boolean {
        val tool = tool()
        val exe = tool.executable ?: return false
        return ideation.getOrPut(toolKey(tool.prefix, exe)) { AcadusKbCli.hasCommand(exe, "ideation", tool.prefix) }
    }

    /**
     * `acadus-kb ideation result add --run <export> --outcome ... --statement ... [--tests IDEA@N]`
     * on the project's knowledge base folder. acadus-kb files the status proposal the result earns
     * and never sets an idea's status; the plugin writes nothing into the knowledge base itself.
     */
    fun recordResult(exportFile: File, outcome: String, statement: String, tests: String?, indicator: ProgressIndicator? = null): AcadusKbCli.Result {
        requireFolderConnection("record a result")
        recordResultProblem()?.let { throw KnowledgeBaseException(it) }
        // `--flag=value` for every value, so one that starts with `-` (a statement such as "-0.3 on
        // the error") is never read as a flag.
        val args = mutableListOf("ideation", "result", "add", "--run=${exportFile.path}", "--outcome=$outcome", "--statement=$statement")
        if (!tests.isNullOrBlank()) args += "--tests=${tests.trim()}"
        return run(args, PLAN_TIMEOUT_MS, indicator).also { refreshIfFolder() }
    }

    /**
     * `acadus-kb ideation result add` with arguments the caller built (an experiment's printed
     * command, whose `--run` list and `--experiment` bundle [recordResult] does not know), on the
     * project's knowledge base folder. The same checks as [recordResult].
     */
    fun recordResultWithArgs(addArgs: List<String>, indicator: ProgressIndicator? = null): AcadusKbCli.Result {
        requireFolderConnection("record a result")
        recordResultProblem()?.let { throw KnowledgeBaseException(it) }
        return run(listOf("ideation", "result", "add") + addArgs, PLAN_TIMEOUT_MS, indicator).also { refreshIfFolder() }
    }

    // --- Ideas: planning and feedback ----------------------------------------------------

    /** What the plugin reads of an idea: the fields a plan needs, plus acadus-kb's whole answer. */
    data class KbIdea(
        val id: String,
        val type: String,
        val title: String,
        val statement: String,
        val status: String,
        val version: Int,
        /** The knowledge base's id (`kb-...`), from the idea's `ref`, when acadus-kb reported one. */
        val kbId: String?,
        /** One line per accepted grounding entry: target, relation, and the quote. */
        val grounding: List<String>,
        /** One line per event of the idea's trajectory, oldest first. */
        val trajectory: List<String>
    )

    /** One idea of the list, for a chooser. */
    data class KbIdeaRow(val id: String, val title: String, val type: String, val status: String, val version: Int)

    /** Why ideas cannot be read for this connection, or null. A folder or a command connection can; a hosted one has no CLI to ask. */
    fun ideationProblem(): String? = when (connection().kind) {
        KbConnectionKind.SERVER -> "This project's knowledge base is reached by a server connection, which the plugin cannot read an idea from. " +
            "Connect a local folder or a command in Settings."
        else -> tool().problem(false) ?: if (!ideationSupported()) {
            "The installed acadus-kb${tool().version?.let { " $it" } ?: ""} has no `ideation` command. Upgrade it with `uv tool upgrade acadus-kb`, " +
                "then run `acadus-kb extensions enable ideation` in the knowledge base."
        } else null
    }

    private fun requireIdeation() {
        ideationProblem()?.let { throw KnowledgeBaseException(it) }
    }

    /** `acadus-kb ideation show ID` and `ideation trajectory ID`, folded into a [KbIdea]. */
    fun idea(id: String, indicator: ProgressIndicator? = null): KbIdea {
        requireIdeation()
        val clean = id.trim()
        if (clean.isEmpty()) throw KnowledgeBaseException("Name the idea (an id like idea-trust-calibration-probe-k3x9q2).")
        val show = run(listOf("ideation", "show", clean), PLAN_TIMEOUT_MS, indicator)
        val body = show.json
        if (!show.ok || body == null) throw KnowledgeBaseException("Idea $clean was not found in the knowledge base: ${show.failureMessage()}")
        fun text(o: JsonObject?, key: String) = (o?.get(key) as? kotlinx.serialization.json.JsonPrimitive)?.contentOrNull.orEmpty()
        val current = body["current"] as? JsonObject
        val front = body["frontmatter"] as? JsonObject
        val ref = text(body, "ref")
        val grounding = (body["grounding"] as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }.map { g ->
            "${text(g, "target")} (${text(g, "relation")}): \"${text(g, "evidence")}\""
        }
        val trajectory = run(listOf("ideation", "trajectory", clean), PLAN_TIMEOUT_MS, indicator).json
            ?.get("events").let { it as? JsonArray }.orEmpty().mapNotNull { it as? JsonObject }.map { e ->
                val kind = text(e, "kind")
                val detail = listOf("statement", "outcome", "title", "status", "target").map { text(e, it) }.firstOrNull { it.isNotBlank() }.orEmpty()
                "${text(e, "at")} $kind $detail".trim()
            }
        return KbIdea(
            id = clean,
            type = text(current, "type").ifBlank { text(front, "type") },
            title = text(front, "title"),
            statement = text(current, "statement").ifBlank { text(front, "statement") },
            status = text(front, "status"),
            version = (current?.get("version") as? kotlinx.serialization.json.JsonPrimitive)?.intOrNull
                ?: (front?.get("version") as? kotlinx.serialization.json.JsonPrimitive)?.intOrNull ?: 1,
            kbId = Regex("^acadus-kb:(kb-[0-9a-z]+)/").find(ref)?.groupValues?.get(1),
            grounding = grounding,
            trajectory = trajectory
        )
    }

    /** `acadus-kb ideation list`, newest change first as acadus-kb returns it. */
    fun ideas(limit: Int = 100, indicator: ProgressIndicator? = null): List<KbIdeaRow> {
        requireIdeation()
        val res = run(listOf("ideation", "list", "--layer=local", "--limit=$limit"), PLAN_TIMEOUT_MS, indicator)
        if (!res.ok) throw KnowledgeBaseException("Listing ideas failed: ${res.failureMessage()}")
        return (res.json?.get("ideas") as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }.map { o ->
            fun s(k: String) = (o[k] as? kotlinx.serialization.json.JsonPrimitive)?.contentOrNull.orEmpty()
            KbIdeaRow(s("id").ifBlank { s("idea_id") }, s("title"), s("type"), s("status"), (o["version"] as? kotlinx.serialization.json.JsonPrimitive)?.intOrNull ?: 1)
        }
    }

    /**
     * `acadus-kb ideation suggest`: files an `ideation-suggest` proposal for a person to accept or drop.
     * It never creates the idea. Every value is passed as `--flag=value`, so one that starts with `-` is
     * never read as a flag.
     */
    fun fileSuggestion(type: String, title: String, statement: String, rationale: String, indicator: ProgressIndicator? = null): AcadusKbCli.Result {
        requireIdeation()
        return asSomeone(listOf("ideation", "suggest", "--type=$type", "--title=$title", "--statement=$statement", "--rationale=$rationale"), indicator)
    }

    /** `acadus-kb ideation propose-edit IDEA`: files an `ideation-edit` proposal. It never changes the idea. */
    fun fileEdit(ideaId: String, statement: String, rationale: String, indicator: ProgressIndicator? = null): AcadusKbCli.Result {
        requireIdeation()
        return asSomeone(listOf("ideation", "propose-edit", ideaId, "--rationale=$rationale", "--statement=$statement"), indicator)
    }

    /**
     * Runs a command that records who acted. acadus-kb takes the name from `--user`, then `ACADUS_USER`, then the knowledge
     * base repository's `user.email`. When it finds none ("who is acting?"), the project's own git `user.email` is passed
     * as `--user` and the command repeated; with no such email the refusal is returned as it is.
     */
    private fun asSomeone(args: List<String>, indicator: ProgressIndicator?, timeoutMs: Int = PLAN_TIMEOUT_MS): AcadusKbCli.Result {
        var res = run(args, timeoutMs, indicator)
        if (!res.ok && "who is acting" in res.failureMessage()) {
            val email = runCatching {
                val out = ProcessBuilder("git", "config", "user.email").directory(baseDir()).redirectErrorStream(false).start()
                out.inputStream.readBytes().toString(Charsets.UTF_8).trim().also { out.waitFor() }
            }.getOrDefault("")
            if (email.isNotEmpty()) res = run(args + "--user=$email", timeoutMs, indicator)
        }
        return res.also { refreshIfFolder() }
    }

    /**
     * Whether the installed acadus-kb has `serve mcp --read-only`, a server that offers no tool that writes or costs money.
     * Read from `serve --help` once per executable, so an older acadus-kb (which rejects the flag as an unrecognized argument)
     * is detected by what it does, not by its version number.
     */
    fun mcpReadOnlySupported(): Boolean {
        val tool = tool()
        val exe = tool.executable ?: return false
        return readOnlyMcp.getOrPut(toolKey(tool.prefix, exe)) { AcadusKbCli.helpMentions(exe, listOf("serve"), "--read-only", tool.prefix) }
    }

    // --- Citation check ------------------------------------------------------------------

    /**
     * The acadus-kb installed on this machine, whatever the knowledge base connection is. `cite-check` reads a `.bib`
     * file of this project, which a command prefix (Docker, SSH) would not see, so it never goes through [tool]'s prefix.
     */
    fun localTool(): KnowledgeBaseTool {
        val exe = AcadusKbCli.resolveExecutable(AcadusSettings.getInstance().state.acadusKbExecutablePath)
            ?: return KnowledgeBaseTool(null, null)
        return versions.getOrPut(toolKey(emptyList(), exe)) { KnowledgeBaseTool(exe, AcadusKbCli.version(exe)) }
    }

    /** Why Check Citations cannot run here (acadus-kb missing, not running, or without `cite-check`), or null. */
    fun citeCheckProblem(): String? {
        val tool = localTool()
        val exe = tool.executable
            ?: return "acadus-kb is not installed. Install it with `${AcadusKbCli.INSTALL_COMMAND}`, or set its path in Settings > Tools > Acadus."
        val version = tool.version ?: return "acadus-kb at $exe does not run (`acadus-kb --version` failed)."
        val old = "acadus-kb $version has no cite-check command; Check Citations needs acadus-kb ${AcadusKbCli.MIN_VERSION_CITE_CHECK} or later. Upgrade with `uv tool upgrade acadus-kb`."
        if (!AcadusKbCli.isAtLeast(version, AcadusKbCli.MIN_VERSION_CITE_CHECK)) return old
        // Read from `cite-check --help`, once per executable: a build can carry the version number before it has the command.
        val has = citeCheck.getOrPut(toolKey(emptyList(), exe)) { AcadusKbCli.hasCommand(exe, "cite-check") }
        return if (has) null else old
    }

    /**
     * Runs `acadus-kb cite-check` on [bib], with the project's knowledge base (`--kb`) when it is a local folder that
     * exists, so entries also say whether the paper is in it. [only] limits the check to those citation keys and
     * [offline] switches the network off. Exit code 1 (problems found) is a report like any other; a usage error,
     * a missing acadus-kb, or output that is no report throws [KnowledgeBaseException]. Cancelling [indicator] stops the process.
     */
    fun checkCitations(bib: File, offline: Boolean = false, only: List<String> = emptyList(), indicator: ProgressIndicator? = null): CiteCheckReport {
        citeCheckProblem()?.let { throw KnowledgeBaseException(it) }
        val exe = localTool().executable!!
        val kbRoot = if (isFolder() && File(root(), CONFIG_FILE).isFile) root().path else null
        val args = buildList {
            add("cite-check"); add(bib.path); add("--json")
            if (offline) add("--offline")
            if (only.isNotEmpty()) { add("--only"); addAll(only) }
        }
        val res = AcadusKbCli.run(AcadusKbCli.commandLine(exe, kbRoot, args, baseDir()), CITE_TIMEOUT_MS, indicator)
        indicator?.checkCanceled()
        CiteCheckReport.parse(res.json)?.let { return it }
        throw KnowledgeBaseException("Check Citations failed: ${res.failureMessage()}")
    }

    // --- Submission check ----------------------------------------------------------------

    /** Why Check Before Submission cannot run here (acadus-kb missing, not running, or without `submit-check`), or null. */
    fun submitCheckProblem(): String? {
        val tool = localTool()
        val exe = tool.executable
            ?: return "acadus-kb is not installed. Install it with `${AcadusKbCli.INSTALL_COMMAND}`, or set its path in Settings > Tools > Acadus."
        val version = tool.version ?: return "acadus-kb at $exe does not run (`acadus-kb --version` failed)."
        // Read from `submit-check --help`, once per executable.
        val has = submitCheckCommand.getOrPut(toolKey(emptyList(), exe)) { AcadusKbCli.hasCommand(exe, "submit-check") }
        return if (has) null
        else "acadus-kb $version has no submit-check command; Check Before Submission needs a newer acadus-kb. Upgrade with `uv tool upgrade acadus-kb`."
    }

    /** The venues acadus-kb has rules for, with the one whose style [tex] loads. */
    fun submissionVenues(tex: File, indicator: ProgressIndicator? = null): SubmissionVenues {
        val res = submitCheckRun(listOf("submit-check", tex.path, "--venues", "--json"), indicator)
        return SubmissionReport.parseVenues(res.json)
            ?: throw KnowledgeBaseException("Check Before Submission failed: ${res.failureMessage()}")
    }

    /**
     * Runs `acadus-kb submit-check` on [tex]. It reads files of this project, so it uses the acadus-kb of this
     * machine, without a command prefix. Exit code 1 (findings) is a report like any other.
     */
    fun submitCheck(tex: File, venue: String? = null, offline: Boolean = false, indicator: ProgressIndicator? = null): SubmissionReport {
        val args = buildList {
            add("submit-check"); add(tex.path); add("--json")
            if (venue != null) add("--venue=$venue")
            if (offline) add("--offline")
        }
        val res = submitCheckRun(args, indicator)
        return SubmissionReport.parse(res.json)
            ?: throw KnowledgeBaseException("Check Before Submission failed: ${res.failureMessage()}")
    }

    private fun submitCheckRun(args: List<String>, indicator: ProgressIndicator?): AcadusKbCli.Result {
        submitCheckProblem()?.let { throw KnowledgeBaseException(it) }
        val res = AcadusKbCli.run(AcadusKbCli.commandLine(localTool().executable!!, null, args, baseDir()), CITE_TIMEOUT_MS, indicator)
        indicator?.checkCanceled()
        return res
    }

    // --- Sessions and trajectories -------------------------------------------------------

    /** What `acadus-kb ideation trajectory ID` answered, whole. Throws when the idea is not in this knowledge base. */
    fun ideaTrajectory(id: String, indicator: ProgressIndicator? = null): JsonObject {
        requireIdeation()
        val clean = id.trim()
        if (clean.isEmpty()) throw KnowledgeBaseException("Name the idea (an id like idea-trust-calibration-probe-k3x9q2).")
        val res = run(listOf("ideation", "trajectory", clean), PLAN_TIMEOUT_MS, indicator)
        val body = res.json
        if (!res.ok || body == null) throw KnowledgeBaseException("The trajectory of $clean could not be read: ${res.failureMessage()}")
        return body
    }

    /** `acadus-kb ideation result show ID`, whole; null when acadus-kb has no such result or cannot say. */
    fun resultDetails(resultId: String, indicator: ProgressIndicator? = null): JsonObject? {
        if (ideationProblem() != null) return null
        val res = run(listOf("ideation", "result", "show", resultId.trim()), PLAN_TIMEOUT_MS, indicator)
        return res.json?.takeIf { res.ok }
    }

    /**
     * Whether `ideation session new` takes `--seed TEXT`, an opening context stored with the session without
     * calling a model. Read from the command's help, once per executable. No acadus-kb has it today, so
     * [startSession] normally starts an empty session and the caller sends the seed as a turn.
     */
    fun sessionSeedSupported(): Boolean {
        val tool = tool()
        val exe = tool.executable ?: return false
        return seeding.getOrPut(toolKey(tool.prefix, exe)) { AcadusKbCli.helpMentions(exe, listOf("ideation", "session", "new"), "--seed", tool.prefix) }
    }

    /** A started session: its id and whether [seed] was stored with it (only with [sessionSeedSupported]). */
    data class StartedSession(val id: String, val seeded: Boolean, val raw: AcadusKbCli.Result)

    /**
     * `acadus-kb ideation session new --title TITLE`, with `--seed` when acadus-kb takes it and a [seed] is given.
     * Starting a session calls no model and costs nothing. The session is visible to every reader of the knowledge base.
     */
    fun startSession(title: String, seed: String? = null, indicator: ProgressIndicator? = null): StartedSession {
        requireIdeation()
        val useSeed = !seed.isNullOrBlank() && sessionSeedSupported()
        val args = mutableListOf("ideation", "session", "new", "--title=${title.trim()}")
        if (useSeed) args += "--seed=${seed!!.trim()}"
        val res = asSomeone(args, indicator)
        val id = res.string("session")
        if (!res.ok || id == null) throw KnowledgeBaseException("The session could not be started: ${res.failureMessage()}")
        return StartedSession(id, useSeed, res)
    }

    /** `ideation say --plan`: the estimate for a turn, in US dollars, and nothing is called or stored. Null when acadus-kb gave none. */
    fun sayEstimateUsd(session: String, text: String, indicator: ProgressIndicator? = null): Double? {
        requireIdeation()
        val res = asSomeone(listOf("ideation", "say", "--plan", session, text), indicator)
        return ((res.json?.get("estimate") as? JsonObject)?.get("total_usd") as? kotlinx.serialization.json.JsonPrimitive)?.doubleOrNull
    }

    /** `ideation say SESSION TEXT`: stores the turn, calls a model for the reply, and files suggestions. This costs money. */
    fun say(session: String, text: String, indicator: ProgressIndicator? = null): AcadusKbCli.Result {
        requireIdeation()
        return asSomeone(listOf("ideation", "say", session, text), indicator, PULL_TIMEOUT_MS)
    }

    // --- Setup ---------------------------------------------------------------------------

    /**
     * `acadus-kb init` at the configured in-project path. Inside a git repository the knowledge
     * base shares the project's history (`--no-git`), so syncs leave their changes for the user
     * to commit with the rest of the project instead of committing on their own.
     */
    fun create(indicator: ProgressIndicator?): File {
        requireFolderConnection("create a knowledge base")
        val exe = requireTool()
        AcadusProjectSettings.getInstance(project).state.knowledgeBaseExternalPath = ""
        val root = root()
        if (File(root, CONFIG_FILE).isFile) throw KnowledgeBaseException("A knowledge base already exists at ${displayPath(root)}.")
        val args = mutableListOf("init", root.path, "--name", project.name)
        if (insideGitRepository(baseDir())) args += "--no-git"
        val res = AcadusKbCli.run(AcadusKbCli.command(exe, null, args), SETUP_TIMEOUT_MS, indicator)
        if (!res.ok) throw KnowledgeBaseException("acadus-kb init failed: ${res.failureMessage()}")
        afterSetup(root)
        return root
    }

    /** Points this project at an existing knowledge base folder. */
    fun link(folder: File) {
        requireFolderConnection("link a folder")
        val root = folder.absoluteFile
        if (!File(root, CONFIG_FILE).isFile) throw KnowledgeBaseException("${root.path} has no $CONFIG_FILE, so it is not an acadus-kb knowledge base.")
        val relative = relativeToProject(root)
        val settings = AcadusProjectSettings.getInstance(project).state
        if (relative != null) {
            settings.knowledgeBaseExternalPath = ""
            writeProjectPath(relative)
        } else {
            settings.knowledgeBaseExternalPath = root.path
        }
        afterSetup(root)
    }

    /**
     * Gives Claude Code this project's knowledge base and no other: the acadus-kb skill in the
     * project's `.claude/skills/`, the MCP server at Claude Code's local scope (private to the
     * user and keyed to this directory, so its absolute `--kb` is never committed), and a
     * CLAUDE.md section pointing at the skill.
     */
    fun connectAgents(indicator: ProgressIndicator?): List<String> {
        when (connection().kind) {
            KbConnectionKind.SERVER -> return connectHostedAgents(indicator)
            KbConnectionKind.COMMAND -> throw KnowledgeBaseException(
                "Agents cannot be connected from the IDE to a knowledge base reached through a command. In a terminal, run " +
                    "`acadus-kb agent install claude --docker <container>` for a container, or register `serve mcp` with Claude Code by hand."
            )
            KbConnectionKind.FOLDER -> {}
        }
        val exe = requireTool()
        val root = requirePresent()
        val res = AcadusKbCli.run(
            AcadusKbCli.command(exe, root, listOf("agent", "install", "claude", "--scope", "local", "--name", SERVER_NAME), baseDir()),
            SETUP_TIMEOUT_MS, indicator
        )
        val steps = (res.json?.get("steps") as? JsonArray)?.map { it.jsonPrimitive.content }.orEmpty()
        if (res.exitCode != 0 && res.status != "partial") throw KnowledgeBaseException("acadus-kb agent install failed: ${res.failureMessage()}")
        appendClaudeMdSection(root)
        if (res.status == "success") {
            val settings = AcadusProjectSettings.getInstance(project).state
            settings.knowledgeBaseAgentsConnectedPath = baseDir().path
            settings.knowledgeBaseAgentsConnectedVersion = tool().version.orEmpty()
        }
        refresh(baseDir().resolve(".claude"))
        refresh(baseDir().resolve("CLAUDE.md"))
        return if (res.status == "success") steps else steps + "Claude Code was not reachable, so the server was not registered; run the command above, or Connect Agents again once `claude` is on PATH."
    }

    /**
     * Registers the hosted knowledge base's MCP endpoint (`<server>/kb/<slug>/mcp`) with Claude
     * Code at local scope. The Authorization header holds the variable's name, `${ENV}`, in place of the token: Claude
     * Code expands it from its own environment when it connects, so the token is in no config
     * file and on no command line. The user exports the variable where Claude Code starts.
     */
    private fun connectHostedAgents(indicator: ProgressIndicator?): List<String> {
        val connection = connection()
        val url = connection.hostedUrl ?: throw KnowledgeBaseException("Set the server address and the knowledge base's slug in Settings first.")
        KbServers.problem(connection.serverUrl)?.let { throw KnowledgeBaseException(it) }
        val env = KbServers.tokenEnv(connection.serverUrl)
        val claude = AcadusSettings.getInstance().state.claudeCliExecutablePath.ifBlank { "claude" }
        fun claudeCmd(vararg args: String) = GeneralCommandLine(listOf(claude) + args)
            .withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE).withWorkDirectory(baseDir())
        val manual = "claude mcp add --scope local --transport http $SERVER_NAME $url/mcp --header 'Authorization: Bearer \$$env'"
        // A server of that name from an earlier connection is replaced; a failure here only means there was none.
        runCatching { CapturingProcessHandler(claudeCmd("mcp", "remove", "--scope", "local", SERVER_NAME)).runProcess(30_000, true) }
        val added = runCatching {
            CapturingProcessHandler(claudeCmd("mcp", "add", "--scope", "local", "--transport", "http", SERVER_NAME, "$url/mcp",
                "--header", "Authorization: Bearer \${$env}")).runProcess(60_000, true)
        }.getOrNull()
        if (added == null || added.exitCode != 0) {
            throw KnowledgeBaseException("Claude Code was not reachable, so the server was not registered. Once `claude` is on PATH, run: $manual")
        }
        val settings = AcadusProjectSettings.getInstance(project).state
        settings.knowledgeBaseAgentsConnectedPath = baseDir().path
        settings.knowledgeBaseAgentsConnectedVersion = ""
        return listOf(
            "claude mcp add --scope local --transport http $SERVER_NAME $url/mcp (the header names \${$env}, not the token)",
            "Set $env to your access token in the environment Claude Code starts in; Claude Code reads it when it connects."
        )
    }

    private fun requireFolderConnection(what: String) {
        if (!isFolder()) throw KnowledgeBaseException("Cannot $what: this project's knowledge base is reached by a ${connection().kind.id} connection. Switch to a local folder in Settings first.")
    }

    private fun afterSetup(root: File) {
        AcadusConfig.getInstance(project).invalidate()
        refresh(root)
        excludeStateFolder(root)
        project.messageBus.syncPublisher(AcadusEvents.TOPIC).knowledgeBaseChanged()
    }

    // --- Sync and add --------------------------------------------------------------------

    fun planSync(indicator: ProgressIndicator?): KnowledgeBasePlan =
        plan(run(listOf("sync", "--plan"), PLAN_TIMEOUT_MS, indicator))

    fun sync(indicator: ProgressIndicator?, budgetUsd: Double = budget()): AcadusKbCli.Result =
        run(listOf("sync", "--budget-usd", budgetUsd.toString()), LONG_TIMEOUT_MS, indicator).also { refreshIfFolder() }

    fun planAdd(items: List<String>, indicator: ProgressIndicator?): KnowledgeBasePlan {
        requireReadableByCli(items)
        return plan(run(listOf("add", "--plan", "--on-duplicate", "skip") + items, PLAN_TIMEOUT_MS, indicator))
    }

    /** Adds papers; an item that likely duplicates one already there is skipped. */
    fun add(items: List<String>, indicator: ProgressIndicator?, budgetUsd: Double = budget()): AcadusKbCli.Result {
        requireReadableByCli(items)
        return run(listOf("add", "--on-duplicate", "skip", "--budget-usd", budgetUsd.toString()) + items, LONG_TIMEOUT_MS, indicator)
            .also { refreshIfFolder() }
    }

    fun budget(): Double = AcadusSettings.getInstance().state.knowledgeBaseBudgetUsd.takeIf { it > 0 } ?: 5.0

    /** A command connection runs acadus-kb elsewhere, where this machine's files do not exist. */
    private fun requireReadableByCli(items: List<String>) {
        if (connection().kind == KbConnectionKind.COMMAND && items.any { File(it).exists() }) {
            throw KnowledgeBaseException(
                "A knowledge base reached through a command cannot read files from this machine. Add DOIs, arXiv ids, or URLs, " +
                    "or copy the files into the container or host first."
            )
        }
    }

    private fun refreshIfFolder() {
        if (isFolder()) refresh(root())
    }

    private fun run(args: List<String>, timeoutMs: Int, indicator: ProgressIndicator?): AcadusKbCli.Result {
        val exe = requireTool()
        return AcadusKbCli.run(cli(exe, args, withTokens = false), timeoutMs, indicator)
    }

    /**
     * The command line for one CLI call on this project's knowledge base: through the command
     * prefix for a command connection, with the upstreams' tokens in the child's environment when
     * [withTokens] is set (folder connections only, since a prefix may not pass an environment on).
     */
    private fun cli(exe: String, args: List<String>, withTokens: Boolean): GeneralCommandLine {
        val connection = connection()
        return when (connection.kind) {
            KbConnectionKind.FOLDER -> {
                val root = requirePresent()
                AcadusKbCli.commandLine(exe, root.path, args, root, environment = if (withTokens) tokenEnvironment() else emptyMap())
            }
            KbConnectionKind.COMMAND -> {
                if (connection.commandPrefix.isEmpty()) throw KnowledgeBaseException("Set the command that reaches acadus-kb in Settings first.")
                AcadusKbCli.commandLine(exe, connection.remoteRoot.ifBlank { null }, args, prefix = connection.commandPrefix)
            }
            KbConnectionKind.SERVER -> throw KnowledgeBaseException(notAFolder())
        }
    }

    private fun plan(res: AcadusKbCli.Result): KnowledgeBasePlan {
        if (!res.ok) throw KnowledgeBaseException("acadus-kb could not plan the run: ${res.failureMessage()}")
        val plan = res.json?.get("plan") as? JsonObject
        fun int(key: String) = plan?.get(key)?.jsonPrimitive?.intOrNull ?: 0
        return KnowledgeBasePlan(int("intake"), int("cards_planned"), plan?.get("estimated_cost_usd")?.jsonPrimitive?.doubleOrNull ?: 0.0, plan)
    }

    // --- Web server ----------------------------------------------------------------------

    /**
     * This project's lease on the knowledge base's web server, started on first use and shared
     * with every other project in this IDE that uses the same knowledge base. Blocking.
     */
    fun webServer(indicator: ProgressIndicator? = null): KbWebServer {
        if (connection().kind == KbConnectionKind.COMMAND) {
            throw KnowledgeBaseException(
                "A knowledge base reached through a command has no web UI in the IDE: its server would run inside the container or on the remote host. " +
                    "Open the web UI it publishes in a browser, or switch to a local folder in Settings."
            )
        }
        val exe = requireTool()
        val root = requirePresent()
        val environment = tokenEnvironment()
        val registry = service<KbWebServerRegistry>()
        val key = KbWebServerRegistry.key(root)
        synchronized(this) {
            val held = leasedKey
            // The project was pointed at another knowledge base since it took its lease.
            if (held != null && held != key) {
                registry.release(held)
                leasedKey = null
            }
            val server = registry.acquire(root, exe, alreadyLeased = leasedKey != null, indicator = indicator, environment = environment)
            leasedKey = key
            return server
        }
    }

    /** Gives up this project's lease; the server stops when no other project holds one. */
    fun releaseWebServer() {
        val held = synchronized(this) { leasedKey.also { leasedKey = null } } ?: return
        serviceIfCreated<KbWebServerRegistry>()?.release(held)
    }

    override fun dispose() = releaseWebServer()

    // --- Helpers -------------------------------------------------------------------------

    private fun relativeToProject(root: File): String? {
        val base = runCatching { baseDir().canonicalFile.toPath() }.getOrNull() ?: return null
        val path = root.canonicalFile.toPath()
        if (!path.startsWith(base)) return null
        return base.relativize(path).toString().replace(File.separatorChar, '/').ifEmpty { "." }
    }

    /** Sets acadus.knowledge-base.path in the committed .acadus/acadus.conf; a later key wins in HOCON. */
    private fun writeProjectPath(relative: String) {
        val config = AcadusConfig.getInstance(project)
        if (relative == config.knowledgeBasePath()) return
        val conf = config.projectConfFile() ?: File(baseDir(), ".acadus/acadus.conf")
        conf.parentFile.mkdirs()
        conf.writeText(withKnowledgeBasePath(if (conf.isFile) conf.readText() else "", relative))
        config.invalidate()
        refresh(conf)
    }

    private fun appendClaudeMdSection(root: File) {
        val claudeMd = File(baseDir(), "CLAUDE.md")
        val text = if (claudeMd.isFile) claudeMd.readText() else ""
        if (text.contains(CLAUDE_MD_HEADING)) return
        val where = relativeToProject(root)?.let { "in `$it/`" } ?: "linked from outside this repository"
        val section = claudeMdSection(where)
        claudeMd.writeText(if (text.isEmpty()) section else text.trimEnd() + "\n\n" + section)
    }

    /** Keeps the derived index, text cache, and PDFs out of indexing. */
    private fun excludeStateFolder(root: File) {
        val state = File(root, ".acadus-kb")
        ApplicationManager.getApplication().invokeLater({
            if (project.isDisposed) return@invokeLater
            val rootVf = LocalFileSystem.getInstance().refreshAndFindFileByIoFile(root) ?: return@invokeLater
            if (!ProjectFileIndex.getInstance(project).isInContent(rootVf)) return@invokeLater
            val module = ModuleUtilCore.findModuleForFile(rootVf, project) ?: return@invokeLater
            val contentRoot = ProjectFileIndex.getInstance(project).getContentRootForFile(rootVf) ?: return@invokeLater
            val url = VfsUtil.pathToUrl(state.path)
            WriteAction.run<RuntimeException> {
                ModuleRootModificationUtil.updateExcludedFolders(module, contentRoot, emptyList(), listOf(url))
            }
        }, project.disposed)
    }

    private fun refresh(file: File) {
        LocalFileSystem.getInstance().refreshIoFiles(listOf(file), true, true, null)
    }

    companion object {
        const val CONFIG_FILE = "acadus-kb.toml"

        /** The same name in every project, so the skill's tool names are stable and a user-scope server of that name is shadowed. */
        const val SERVER_NAME = "acadus-kb"

        const val CLAUDE_MD_HEADING = "## Literature knowledge base"

        private const val SETUP_TIMEOUT_MS = 120_000
        private const val PULL_TIMEOUT_MS = 10 * 60 * 1000
        private const val PLAN_TIMEOUT_MS = 300_000
        private const val LONG_TIMEOUT_MS = 6 * 60 * 60 * 1000
        private const val CITE_TIMEOUT_MS = 30 * 60 * 1000

        private val versions = ConcurrentHashMap<String, KnowledgeBaseTool>()
        private val contribute = ConcurrentHashMap<String, Boolean>()
        private val ideation = ConcurrentHashMap<String, Boolean>()
        private val seeding = ConcurrentHashMap<String, Boolean>()
        private val readOnlyMcp = ConcurrentHashMap<String, Boolean>()
        private val citeCheck = ConcurrentHashMap<String, Boolean>()
        private val submitCheckCommand = ConcurrentHashMap<String, Boolean>()

        private fun toolKey(prefix: List<String>, executable: String) = (prefix + executable).joinToString("\u0000")

        fun getInstance(project: Project): KnowledgeBaseService = project.service()

        internal fun claudeMdSection(where: String) = """
$CLAUDE_MD_HEADING

This project has an acadus-kb knowledge base of the papers behind it, $where. When a question
touches what the literature says (claims, open challenges, disagreements, how ideas connect, what
to read next), or a manuscript sentence needs a citation, follow the `acadus-kb` skill
(`.claude/skills/acadus-kb/SKILL.md`) and use the `$SERVER_NAME` MCP tools. Cite claims as
`[[<paper_id>#cN]]`. Never edit files in the knowledge base folder directly; adding papers and
syncing are the user's commands (the Acadus knowledge base actions, or `acadus-kb add` and `sync`).
""".trimStart()

        /** [conf] with acadus.knowledge-base.path set: a dotted line is replaced, else one is appended, which wins in HOCON. */
        internal fun withKnowledgeBasePath(conf: String, relative: String): String {
            val line = "acadus.knowledge-base.path = \"" + relative.replace("\\", "\\\\").replace("\"", "\\\"") + "\""
            val existing = Regex("""(?m)^[ \t]*acadus\.knowledge-base\.path[ \t]*[=:].*$""")
            if (existing.containsMatchIn(conf)) return conf.replace(existing, Regex.escapeReplacement(line))
            return conf + (if (conf.isEmpty() || conf.endsWith("\n")) "" else "\n") + line + "\n"
        }

        internal fun insideGitRepository(dir: File): Boolean =
            generateSequence(dir.absoluteFile) { it.parentFile }.any { File(it, ".git").exists() }

        internal fun kbName(root: File): String? {
            val text = runCatching { File(root, CONFIG_FILE).readText() }.getOrNull() ?: return null
            var inKb = false
            for (raw in text.lines()) {
                val line = raw.trim()
                if (line.startsWith("[")) { inKb = line == "[kb]"; continue }
                val match = Regex("""^name\s*=\s*"(.*)"\s*(#.*)?$""").find(line) ?: continue
                if (inKb) return match.groupValues[1].ifBlank { null }
            }
            return null
        }

        private fun countMarkdown(dir: File): Int =
            dir.walkTopDown().count { it.isFile && it.name.endsWith(".md") }
    }
}
