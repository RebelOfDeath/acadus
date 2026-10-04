package com.jetbrains.acadus.engine.kb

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
import com.jetbrains.acadus.adapters.kb.AcadusKbCli
import com.jetbrains.acadus.adapters.kb.KbWebServer
import com.jetbrains.acadus.adapters.kb.KbWebServerRegistry
import com.jetbrains.acadus.settings.AcadusConfig
import com.jetbrains.acadus.settings.AcadusProjectSettings
import com.jetbrains.acadus.settings.AcadusSettings
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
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
    val agentsNeedReconnect: Boolean
) {
    val external: Boolean get() = relativePath == null
}

/** The installed acadus-kb, or why it cannot be used. */
data class KnowledgeBaseTool(val executable: String?, val version: String?) {
    val usable: Boolean get() = executable != null && version != null && AcadusKbCli.isAtLeast(version, AcadusKbCli.MIN_VERSION)

    fun problem(): String? = when {
        executable == null -> "acadus-kb is not installed. Install it with `${AcadusKbCli.INSTALL_COMMAND}`, " +
            "or set its path in Settings > Tools > Acadus."
        version == null -> "acadus-kb at $executable does not run (`acadus-kb --version` failed)."
        !usable -> "acadus-kb $version is too old; Acadus needs ${AcadusKbCli.MIN_VERSION} or later. Upgrade with `uv tool upgrade acadus-kb`."
        else -> null
    }
}

/** What a sync or an add would do, from acadus-kb's own `--plan`. */
data class KnowledgeBasePlan(val papers: Int, val cards: Int, val estimatedCostUsd: Double, val raw: JsonObject?)

class KnowledgeBaseException(message: String) : Exception(message)

/**
 * This project's acadus-kb knowledge base (one per project). Resolves where it lives, runs the
 * CLI against it with an explicit `--kb`, and holds this project's lease on the shared web
 * server, released when the project closes. Nothing here runs unless a feature asks for it.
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

    fun isPresent(): Boolean = File(root(), CONFIG_FILE).isFile

    fun status(): KnowledgeBaseStatus {
        val root = root()
        val present = File(root, CONFIG_FILE).isFile
        val settings = AcadusProjectSettings.getInstance(project).state
        val connectedPath = settings.knowledgeBaseAgentsConnectedPath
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
            agentsNeedReconnect = stale
        )
    }

    /** The installed acadus-kb; runs `--version` once per executable path per IDE session. */
    fun tool(): KnowledgeBaseTool {
        val exe = AcadusKbCli.resolveExecutable(AcadusSettings.getInstance().state.acadusKbExecutablePath)
            ?: return KnowledgeBaseTool(null, null)
        return versions.getOrPut(exe) { KnowledgeBaseTool(exe, AcadusKbCli.version(exe)) }
    }

    private fun cachedTool(): KnowledgeBaseTool? {
        val exe = AcadusKbCli.resolveExecutable(AcadusSettings.getInstance().state.acadusKbExecutablePath) ?: return null
        return versions[exe]
    }

    fun requireTool(): String {
        val tool = tool()
        tool.problem()?.let { throw KnowledgeBaseException(it) }
        return tool.executable!!
    }

    fun requirePresent(): File {
        val root = root()
        if (!File(root, CONFIG_FILE).isFile) {
            throw KnowledgeBaseException("This project has no knowledge base at ${displayPath(root)}. Set one up first.")
        }
        return root
    }

    fun displayPath(root: File = root()): String = relativeToProject(root)?.let { "$it/" } ?: root.path

    // --- Setup ---------------------------------------------------------------------------

    /**
     * `acadus-kb init` at the configured in-project path. Inside a git repository the knowledge
     * base shares the project's history (`--no-git`), so syncs leave their changes for the user
     * to commit with the rest of the project instead of committing on their own.
     */
    fun create(indicator: ProgressIndicator?): File {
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

    private fun afterSetup(root: File) {
        AcadusConfig.getInstance(project).invalidate()
        refresh(root)
        excludeStateFolder(root)
    }

    // --- Sync and add --------------------------------------------------------------------

    fun planSync(indicator: ProgressIndicator?): KnowledgeBasePlan =
        plan(run(listOf("sync", "--plan"), PLAN_TIMEOUT_MS, indicator))

    fun sync(indicator: ProgressIndicator?, budgetUsd: Double = budget()): AcadusKbCli.Result =
        run(listOf("sync", "--budget-usd", budgetUsd.toString()), LONG_TIMEOUT_MS, indicator).also { refresh(root()) }

    fun planAdd(items: List<String>, indicator: ProgressIndicator?): KnowledgeBasePlan =
        plan(run(listOf("add", "--plan", "--on-duplicate", "skip") + items, PLAN_TIMEOUT_MS, indicator))

    /** Adds papers; an item that likely duplicates one already there is skipped. */
    fun add(items: List<String>, indicator: ProgressIndicator?, budgetUsd: Double = budget()): AcadusKbCli.Result =
        run(listOf("add", "--on-duplicate", "skip", "--budget-usd", budgetUsd.toString()) + items, LONG_TIMEOUT_MS, indicator)
            .also { refresh(root()) }

    fun budget(): Double = AcadusSettings.getInstance().state.knowledgeBaseBudgetUsd.takeIf { it > 0 } ?: 5.0

    private fun run(args: List<String>, timeoutMs: Int, indicator: ProgressIndicator?): AcadusKbCli.Result {
        val exe = requireTool()
        val root = requirePresent()
        return AcadusKbCli.run(AcadusKbCli.command(exe, root, args, root), timeoutMs, indicator)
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
        val exe = requireTool()
        val root = requirePresent()
        val registry = service<KbWebServerRegistry>()
        val key = KbWebServerRegistry.key(root)
        synchronized(this) {
            val held = leasedKey
            // The project was pointed at another knowledge base since it took its lease.
            if (held != null && held != key) {
                registry.release(held)
                leasedKey = null
            }
            val server = registry.acquire(root, exe, alreadyLeased = leasedKey != null, indicator = indicator)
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
        private const val PLAN_TIMEOUT_MS = 300_000
        private const val LONG_TIMEOUT_MS = 6 * 60 * 60 * 1000

        private val versions = ConcurrentHashMap<String, KnowledgeBaseTool>()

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
