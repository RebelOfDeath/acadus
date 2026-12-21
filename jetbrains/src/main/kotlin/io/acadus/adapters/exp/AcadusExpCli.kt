package io.acadus.adapters.exp

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.configurations.PathEnvironmentVariableUtil
import com.intellij.execution.process.CapturingProcessHandler
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import io.acadus.settings.AcadusRunnerSettings
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull
import java.io.File

/**
 * The invocation contract for the acadus-exp CLI (`docs/agents/exp/cli.md` of acadus-exp). Every command is
 * run as `acadus-exp -q --project ROOT <args>`: `-q` makes the last line of stdout the command's
 * JSON, which [parse] reads, and `--project` names the project explicitly so that the working
 * directory does not matter.
 */
object AcadusExpCli {

    const val EXECUTABLE = "acadus-exp"
    const val INSTALL_URL = "acadus-exp"
    const val INSTALL_COMMAND = "uv tool install $INSTALL_URL"
    const val UPGRADE_COMMAND = "uv tool upgrade $INSTALL_URL"

    /** The first acadus-exp that reads the run kinds `r`, `julia`, `matlab`, `octave` and `stata` and `build` and `toolchain` of `command`. */
    const val LANGUAGES_MINIMUM = "3.0.0"

    /** The sentence added to a manifest problem that an acadus-exp older than 3.0.0 reports for a newer kind or field. TypeScript: `ACADUS_EXP_UPGRADE_HINT`. */
    const val UPGRADE_HINT = "This needs acadus-exp $LANGUAGES_MINIMUM or later. Upgrade with $UPGRADE_COMMAND."

    /** What acadus-exp 0.2.0 says about a run kind or a `command` field that 3.0.0 added: `has unknown kind 'r'`, `has unknown field 'build' for kind 'command'`. */
    private val NEWER_THAN_INSTALLED =
        Regex("has unknown kind '(?:r|julia|matlab|octave|stata)'|has unknown field '(?:build|toolchain)' for kind 'command'")

    /** [message] with [UPGRADE_HINT] when it names a kind or field only acadus-exp 3.0.0 or later reads. */
    fun withUpgradeHint(message: String): String {
        if (!NEWER_THAN_INSTALLED.containsMatchIn(message) || UPGRADE_HINT in message) return message
        return message.trimEnd('.', ' ', '\n', '\t') + ". " + UPGRADE_HINT
    }

    /** An executable and how it was found: `configured`, `PATH`, `uv tool`, or `project venv`. */
    data class Found(val path: String, val source: String) {
        override fun toString() = "$path ($source)"
    }

    /**
     * Every acadus-exp the plugin can find, in the order it prefers them: the configured one, the
     * one on the login shell's PATH, uv's tool directory (`~/.local/bin`, which an IDE started
     * from the Dock may not have on its PATH), and the project's own `.venv/bin` or `venv/bin`.
     */
    fun detect(projectRoot: File?, configured: String = ""): List<Found> {
        val found = mutableListOf<Found>()
        fun add(path: String?, source: String) {
            if (path != null && found.none { File(it.path).absoluteFile == File(path).absoluteFile }) found += Found(path, source)
        }
        val name = configured.trim()
        if (name.isNotEmpty()) add(resolveConfigured(name), "configured")
        PathEnvironmentVariableUtil.findInPath(EXECUTABLE)?.let { add(it.path, "PATH") }
        File(System.getProperty("user.home"), ".local/bin/$EXECUTABLE").takeIf { it.canExecute() }?.let { add(it.path, "uv tool") }
        if (projectRoot != null) {
            for (venv in listOf(".venv", "venv")) {
                File(projectRoot, "$venv/bin/$EXECUTABLE").takeIf { it.canExecute() }?.let { add(it.path, "project venv") }
            }
        }
        return found
    }

    /** A configured value as a path to an executable: a path as is, a bare name through PATH. Null when it does not run. */
    private fun resolveConfigured(name: String): String? {
        if (name.contains(File.separatorChar)) return name.takeIf { File(it).canExecute() }
        return PathEnvironmentVariableUtil.findInPath(name)?.path
    }

    /**
     * The executable a run uses: the configured one, which is never replaced by another when it
     * is set and missing (the person chose it), else the first one [detect] finds.
     */
    fun resolve(project: Project): Found? {
        val configured = AcadusRunnerSettings.getInstance(project).executablePath()
        val root = project.basePath?.let { File(it) }
        val all = detect(root, configured)
        if (configured.isNotEmpty()) return all.firstOrNull { it.source == "configured" }
        return all.firstOrNull()
    }

    /** The outcome of one command: its exit code and the final JSON line, when it printed one. */
    data class Result(
        val exitCode: Int,
        val json: JsonObject?,
        val stdout: String,
        val stderr: String,
        val timedOut: Boolean = false,
        /** The process could not start (a missing or non-executable file). */
        val startError: String? = null
    ) {
        val status: String? get() = string("status")

        /** A success: a JSON line with a status that is not `failure`, and exit code 0. */
        val ok: Boolean get() = startError == null && !timedOut && exitCode == 0 && json != null && status != "failure"

        fun string(key: String): String? = json?.string(key)
        val code: String? get() = string("code")

        /** What to tell the person when the command did not succeed. */
        fun failureMessage(): String = when {
            startError != null -> startError
            timedOut -> "acadus-exp did not answer in time"
            json == null && exitCode == 0 -> "acadus-exp printed no JSON line"
            else -> withUpgradeHint(
                string("reason") ?: string("error")
                    ?: stderr.trim().lines().lastOrNull { it.isNotBlank() }
                    ?: "acadus-exp exited with code $exitCode"
            )
        }
    }

    private val lenient = Json { ignoreUnknownKeys = true }

    fun commandLine(executable: String, projectRoot: File?, args: List<String>): GeneralCommandLine {
        val argv = mutableListOf(executable, "-q")
        if (projectRoot != null) argv += listOf("--project", projectRoot.path)
        argv += args
        val cmd = GeneralCommandLine(argv).withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)
        if (projectRoot != null) cmd.withWorkDirectory(projectRoot)
        return cmd
    }

    /** Runs [args] and parses the answer. Never throws for a process that cannot start or a bad answer: see [Result]. */
    fun run(executable: String, projectRoot: File?, args: List<String>, timeoutMs: Int = 60_000, indicator: ProgressIndicator? = null): Result {
        val cmd = commandLine(executable, projectRoot, args)
        return try {
            val handler = CapturingProcessHandler(cmd)
            val output = if (indicator != null) handler.runProcessWithProgressIndicator(indicator, timeoutMs, true)
            else handler.runProcess(timeoutMs, true)
            Result(output.exitCode, lastJsonLine(output.stdout), output.stdout, output.stderr, output.isTimeout)
        } catch (e: com.intellij.execution.ExecutionException) {
            Result(-1, null, "", "", startError = "acadus-exp could not start: ${e.message}")
        }
    }

    /** The last non-blank line of [stdout], when it is a JSON object. */
    fun lastJsonLine(stdout: String): JsonObject? {
        val line = stdout.lines().lastOrNull { it.isNotBlank() }?.trim() ?: return null
        if (!line.startsWith("{")) return null
        return runCatching { lenient.parseToJsonElement(line).jsonObject }.getOrNull()
    }

    /** `acadus-exp --version` prints `acadus-exp 0.1.0.dev0`; null when the executable does not run. */
    fun version(executable: String): String? {
        val cmd = GeneralCommandLine(executable, "--version").withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)
        val output = runCatching { CapturingProcessHandler(cmd).runProcess(20_000, true) }.getOrNull() ?: return null
        if (output.exitCode != 0) return null
        return output.stdout.trim().removePrefix("acadus-exp").trim().takeIf { it.isNotEmpty() }
    }
}

internal fun JsonObject.string(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString || it.contentOrNull != "null" }?.contentOrNull
internal fun JsonObject.long(key: String): Long? = (this[key] as? JsonPrimitive)?.longOrNull
internal fun JsonObject.int(key: String): Int? = (this[key] as? JsonPrimitive)?.intOrNull
internal fun JsonObject.bool(key: String): Boolean? = (this[key] as? JsonPrimitive)?.booleanOrNull
internal fun JsonObject.array(key: String): JsonArray? = this[key] as? JsonArray
