package io.acadus.adapters.kb

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.configurations.PathEnvironmentVariableUtil
import com.intellij.execution.process.CapturingProcessHandler
import com.intellij.execution.process.ProcessOutput
import com.intellij.openapi.progress.ProgressIndicator
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import java.io.File

/**
 * The invocation contract for the acadus-kb CLI. Every command takes the knowledge base as an
 * explicit `--kb`, since acadus-kb only searches upward from its working directory and would
 * never find `<project>/literature/acadus-kb.toml` from the project root. With `-q` every
 * command prints exactly one JSON line, which [parse] reads.
 */
object AcadusKbCli {

    /** The first version with per-port web cookies, `agent install --scope local`, and `add --plan`. */
    const val MIN_VERSION = "1.1.0"

    /**
     * The first version with `[[upstreams]]`, `pull`, and the org server's API. Needed only when
     * a project connects to a server or subscribes to shared knowledge bases; a project that
     * uses one local knowledge base keeps working with [MIN_VERSION].
     */
    const val MIN_VERSION_SERVER = "2.0.0"

    /** The first version with `cite-check`, which the Check Citations action and the `acadus_check_citations` tool run. */
    const val MIN_VERSION_CITE_CHECK = "2.1.0"

    /** What the CLI is called inside a container or on a remote host reached by a command prefix. */
    const val REMOTE_EXECUTABLE = "acadus-kb"

    const val INSTALL_COMMAND = "uv tool install acadus-kb"

    /** The outcome of one command: its exit code and the final JSON line, when it printed one. */
    data class Result(val exitCode: Int, val json: JsonObject?, val stdout: String, val stderr: String, val timedOut: Boolean = false) {
        val status: String? get() = string("status")
        val ok: Boolean get() = !timedOut && exitCode == 0 && status != "failure"

        fun string(key: String): String? = (json?.get(key) as? JsonPrimitive)?.contentOrNull

        /** What to tell the user when the command did not succeed. */
        fun failureMessage(): String = string("error") ?: string("reason")
            ?: stderr.trim().lines().lastOrNull { it.isNotBlank() }
            ?: if (timedOut) "the command timed out" else "exit code $exitCode"
    }

    private val json = Json { ignoreUnknownKeys = true }

    /**
     * Resolves the configured executable: an absolute path as is, a bare name through the login
     * shell's PATH, then uv's default tool directory, which an IDE started from the Dock may not
     * have on its PATH.
     */
    fun resolveExecutable(configured: String): String? {
        val name = configured.trim().ifBlank { "acadus-kb" }
        if (name.contains(File.separatorChar)) return name.takeIf { File(it).canExecute() }
        PathEnvironmentVariableUtil.findInPath(name)?.let { return it.path }
        val uvTool = File(System.getProperty("user.home"), ".local/bin/$name")
        return uvTool.path.takeIf { uvTool.canExecute() }
    }

    fun command(executable: String, kbRoot: File?, args: List<String>, workDirectory: File? = null): GeneralCommandLine =
        commandLine(executable, kbRoot?.path, args, workDirectory)

    /**
     * [prefix] is a command that runs the CLI somewhere else, such as `docker exec -i NAME` or
     * `ssh HOST`: the argument list becomes `prefix executable [--kb root] -q args`. [environment]
     * is added to the child process only, which is how access tokens reach the CLI: never as an
     * argument, since arguments show up in process listings and logs.
     */
    fun commandLine(
        executable: String,
        kbRoot: String?,
        args: List<String>,
        workDirectory: File? = null,
        prefix: List<String> = emptyList(),
        environment: Map<String, String> = emptyMap()
    ): GeneralCommandLine {
        val argv = prefix.toMutableList()
        argv += executable
        if (kbRoot != null) argv += listOf("--kb", kbRoot)
        argv += "-q"
        argv += args
        val cmd = GeneralCommandLine(argv).withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)
        if (workDirectory != null) cmd.withWorkDirectory(workDirectory)
        if (environment.isNotEmpty()) cmd.withEnvironment(environment)
        return cmd
    }

    fun run(cmd: GeneralCommandLine, timeoutMs: Int, indicator: ProgressIndicator? = null): Result {
        val handler = CapturingProcessHandler(cmd)
        val output = if (indicator != null) handler.runProcessWithProgressIndicator(indicator, timeoutMs, true)
        else handler.runProcess(timeoutMs, true)
        return parse(output)
    }

    fun parse(output: ProcessOutput): Result =
        Result(output.exitCode, lastJsonLine(output.stdout), output.stdout, output.stderr, output.isTimeout)

    internal fun lastJsonLine(stdout: String): JsonObject? {
        val line = stdout.lines().lastOrNull { it.isNotBlank() }?.trim() ?: return null
        if (!line.startsWith("{")) return null
        return runCatching { json.parseToJsonElement(line).jsonObject }.getOrNull()
    }

    /** `acadus-kb --version` prints `acadus-kb 1.1.0`; null when the executable does not run. */
    fun version(executable: String, prefix: List<String> = emptyList()): String? {
        val cmd = GeneralCommandLine(prefix + executable + "--version").withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)
        val output = runCatching { CapturingProcessHandler(cmd).runProcess(20_000, true) }.getOrNull() ?: return null
        if (output.exitCode != 0) return null
        return output.stdout.trim().removePrefix("acadus-kb").trim().takeIf { it.isNotEmpty() }
    }

    /**
     * Whether the installed CLI has the subcommand [name], probed with `name --help`, which every
     * argparse subcommand answers with exit code 0 and an unknown one with 2. Keyed on the
     * command, not the version, since a build can carry a version number before it has every
     * command of that release.
     */
    fun hasCommand(executable: String, name: String, prefix: List<String> = emptyList()): Boolean {
        val cmd = GeneralCommandLine(prefix + executable + name + "--help").withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)
        val output = runCatching { CapturingProcessHandler(cmd).runProcess(20_000, true) }.getOrNull() ?: return false
        return output.exitCode == 0
    }

    /** Whether `<args> --help` of the installed CLI mentions [text] (an option name, say): a probe by behaviour, not by version. */
    fun helpMentions(executable: String, args: List<String>, text: String, prefix: List<String> = emptyList()): Boolean {
        val cmd = GeneralCommandLine(prefix + executable + args + "--help").withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)
        val output = runCatching { CapturingProcessHandler(cmd).runProcess(20_000, true) }.getOrNull() ?: return false
        return output.exitCode == 0 && text in output.stdout
    }

    /** Numeric comparison of dotted versions; a suffix such as `rc1` on a part is ignored. */
    fun isAtLeast(version: String, minimum: String): Boolean {
        fun parts(v: String) = v.split('.').map { part -> part.takeWhile { it.isDigit() }.toIntOrNull() ?: 0 }
        val a = parts(version)
        val b = parts(minimum)
        for (i in 0 until maxOf(a.size, b.size)) {
            val x = a.getOrElse(i) { 0 }
            val y = b.getOrElse(i) { 0 }
            if (x != y) return x > y
        }
        return true
    }
}
