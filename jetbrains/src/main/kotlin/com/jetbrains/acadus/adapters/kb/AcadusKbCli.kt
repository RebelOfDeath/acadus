package com.jetbrains.acadus.adapters.kb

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

    const val INSTALL_COMMAND = "uv tool install git+ssh://git@github.com/JetBrains-Research/acadus-kb.git"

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

    fun command(executable: String, kbRoot: File?, args: List<String>, workDirectory: File? = null): GeneralCommandLine {
        val argv = mutableListOf(executable)
        if (kbRoot != null) argv += listOf("--kb", kbRoot.path)
        argv += "-q"
        argv += args
        val cmd = GeneralCommandLine(argv).withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)
        if (workDirectory != null) cmd.withWorkDirectory(workDirectory)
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
    fun version(executable: String): String? {
        val cmd = GeneralCommandLine(executable, "--version").withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)
        val output = runCatching { CapturingProcessHandler(cmd).runProcess(20_000, true) }.getOrNull() ?: return null
        if (output.exitCode != 0) return null
        return output.stdout.trim().removePrefix("acadus-kb").trim().takeIf { it.isNotEmpty() }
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
