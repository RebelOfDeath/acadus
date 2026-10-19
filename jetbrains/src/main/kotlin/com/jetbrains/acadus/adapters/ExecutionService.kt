package com.jetbrains.acadus.adapters

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.CapturingProcessHandler
import com.intellij.execution.process.ProcessOutput
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.module.ModuleUtil
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.intellij.openapi.projectRoots.Sdk
import com.intellij.openapi.roots.ProjectRootManager
import com.intellij.openapi.vfs.LocalFileSystem
import com.jetbrains.acadus.engine.FingerprintService
import com.jetbrains.acadus.model.ExecutionResult
import com.jetbrains.acadus.model.Producer
import com.jetbrains.acadus.model.RunRecord
import com.jetbrains.acadus.settings.AcadusSettings
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

@Service(Service.Level.PROJECT)
open class ExecutionService(private val project: Project) {

    // encodeDefaults: every field of a run record is written, so `in_git: false` and the empty
    // `outputs_hash` read as what they are rather than as missing.
    private val json = Json { prettyPrint = true; encodeDefaults = true }

    /**
     * Runs [producer]'s script with its declared `args`, `env`, and `cwd`, under the producer's
     * own interpreter when it names one and otherwise the one [configuredInterpreter] finds.
     * Default-interpreter producers used to go through a script-only path that dropped `args`,
     * `env`, and `cwd`.
     */
    open fun runScript(producer: Producer, indicator: ProgressIndicator): ExecutionResult {
        val basePath = project.basePath ?: return ExecutionResult(1, "", "No project base path", 0)
        val interpreter = if (producer.interpreter != "project") {
            producer.interpreter.takeIf { File(it).exists() }
                ?: return ExecutionResult(1, "", "Interpreter not found: ${producer.interpreter}", 0)
        } else {
            resolveInterpreter(producer) ?: return ExecutionResult(1, "", "No Python interpreter configured", 0)
        }

        val timeoutMs = AcadusSettings.getInstance().state.executionTimeoutSeconds * 1_000L
        val workDir = if (!producer.cwd.isNullOrBlank()) File(basePath, producer.cwd).path else basePath
        // `script` is relative to the project root, which isn't the working directory when `cwd` is
        // set. Register as Producer stores an absolute path for a script outside the project.
        val scriptFile = File(producer.script).takeIf { it.isAbsolute } ?: File(basePath, producer.script)
        val commandLine = GeneralCommandLine(listOf(interpreter, scriptFile.path) + producer.args)
            .withWorkDirectory(workDir)
            .withEnvironment(producer.env)
            // Lets the acadus Python helper write its run record under this project's .acadus/,
            // whatever the working directory.
            .withEnvironment(PROJECT_ROOT_ENV, basePath)
            .withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)

        indicator.text = "Running ${producer.script}..."

        val startTime = System.currentTimeMillis()
        return try {
            val handler = CapturingProcessHandler(commandLine)
            val output = handler.runProcessWithProgressIndicator(indicator, timeoutMs.toInt(), true)
            val duration = System.currentTimeMillis() - startTime

            val (stdoutPath, stderrPath) = writeRunRecord(
                producer = producer,
                output = output,
                durationMs = duration
            )

            ExecutionResult(
                exitCode = output.exitCode,
                stdout = output.stdout,
                stderr = output.stderr,
                durationMs = duration,
                stdoutFilePath = stdoutPath,
                stderrFilePath = stderrPath,
                timedOut = output.isTimeout,
                cancelled = output.isCancelled
            )
        } catch (e: Exception) {
            ExecutionResult(1, "", "Execution failed: ${e.message}", System.currentTimeMillis() - startTime)
        }
    }

    /**
     * The interpreter a producer runs under, from project configuration alone: its declared
     * `interpreter` path, else the Python SDK of the module holding its script, else the project
     * SDK. Null when none is configured. Unlike [runScript], never probes PATH, so it is cheap
     * enough for staleness checks.
     */
    fun configuredInterpreter(producer: Producer): String? {
        if (producer.interpreter != "project") return producer.interpreter

        // N9: Module-level Python SDK — matters in multi-module projects
        val scriptVf = LocalFileSystem.getInstance().findFileByPath("${project.basePath}/${producer.script}")
        if (scriptVf != null) {
            val module = ReadAction.compute<com.intellij.openapi.module.Module?, Exception> {
                ModuleUtil.findModuleForFile(scriptVf, project)
            }
            if (module != null) {
                val home = runCatching { com.jetbrains.python.sdk.PythonSdkUtil.findPythonSdk(module) }.getOrNull()?.homePath
                if (home != null && File(home).exists()) return home
            }
        }

        val sdk: Sdk? = ProjectRootManager.getInstance(project).projectSdk
        return sdk?.homePath?.takeIf { File(it).exists() }
    }

    private fun resolveInterpreter(producer: Producer): String? {
        configuredInterpreter(producer)?.let { return it }

        // PATH fallback
        for (name in listOf("python3", "python")) {
            try {
                val result = ProcessBuilder(name, "--version")
                    .redirectErrorStream(true)
                    .start()
                if (result.waitFor() == 0) return name
            } catch (_: Exception) {
                continue
            }
        }

        return null
    }

    /**
     * Writes .out/.err text files and a JSON run record.
     * Returns (stdoutFilePath, stderrFilePath) — null if empty.
     */
    private fun writeRunRecord(
        producer: Producer,
        output: ProcessOutput,
        durationMs: Long
    ): Pair<String?, String?> {
        val producerId = producer.id
        val basePath = project.basePath ?: return Pair(null, null)
        val runsDir = File(basePath, ".acadus/runs")
        runsDir.mkdirs()

        val now = Instant.now()
        val prefix = uniqueRunPrefix(runsDir, producerId, now)

        val stdoutPath = if (output.stdout.isNotEmpty()) {
            val f = File(runsDir, "$prefix.out")
            f.writeText(output.stdout)
            f.absolutePath
        } else null

        val stderrPath = if (output.stderr.isNotEmpty()) {
            val f = File(runsDir, "$prefix.err")
            f.writeText(output.stderr)
            f.absolutePath
        } else null

        val after = fingerprintAfterRun(producer)
        val record = RunRecord(
            producerId = producerId,
            script = producer.script,
            inputs = producer.inputs,
            artifacts = producer.artifacts,
            exitCode = output.exitCode,
            timestamp = now.toString(),
            durationMs = durationMs,
            stdoutFile = stdoutPath?.let { File(it).name },
            stderrFile = stderrPath?.let { File(it).name },
            timedOut = output.isTimeout,
            cancelled = output.isCancelled,
            runId = prefix,
            inputsHash = after?.inputsHash,
            outputsHash = after?.outputsHash.orEmpty(),
            producedAtCommit = after?.commit,
            producedAt = after?.producedAt,
            producedDirty = after?.dirty ?: false,
            inGit = after?.inGit ?: true
        )

        try {
            File(runsDir, "$prefix.json").writeText(json.encodeToString(record))
        } catch (_: Exception) {
        }

        return Pair(stdoutPath, stderrPath)
    }

    private data class AfterRun(
        val inputsHash: String,
        val outputsHash: Map<String, String>,
        val commit: String?,
        val producedAt: String,
        val dirty: Boolean,
        val inGit: Boolean
    )

    /**
     * The fingerprint right after a run: the hashes of what the producer reads and wrote, and the
     * full commit and dirty flag of the project. The files are refreshed first, since the
     * script has just written them behind the IDE's back. Null when it cannot be computed; the
     * run record is then written without it and cannot be exported.
     */
    private fun fingerprintAfterRun(producer: Producer): AfterRun? = try {
        val basePath = project.basePath
        if (basePath != null) {
            val fs = LocalFileSystem.getInstance()
            val paths = producer.artifacts.map { it.path } + producer.inputs.filter { p -> p.none { it == '*' || it == '?' || it == '[' } } + producer.script
            for (path in paths) {
                val file = File(path).takeIf { it.isAbsolute } ?: File(basePath, path)
                fs.refreshAndFindFileByPath(file.path)?.refresh(false, false)
            }
        }
        val fingerprints = FingerprintService(project)
        val vcs = project.service<VcsProvenanceService>()
        val inputs = fingerprints.inputsHash(producer)
        if (inputs.isEmpty()) null else AfterRun(
            inputsHash = inputs,
            // An artifact the run did not write has no hash to record.
            outputsHash = producer.artifacts.associate { it.id to fingerprints.outputHash(it) }.filterValues { it.isNotEmpty() },
            commit = vcs.currentCommitFull(),
            producedAt = Instant.now().toString(),
            dirty = vcs.isDirtyForRecord(),
            inGit = vcs.inGit()
        )
    } catch (_: Exception) {
        null
    }

    companion object {
        /** Read by python/acadus/artifact.py to find the project's .acadus/ directory. */
        const val PROJECT_ROOT_ENV = "ACADUS_PROJECT_ROOT"

        private val runStampFormat = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH-mm-ss-SSS").withZone(ZoneOffset.UTC)

        /**
         * `<producer>-<UTC time to the millisecond>`, plus a counter if a run of the same producer
         * already claimed that name. Second-resolution names let two quick runs overwrite each
         * other's record and logs.
         */
        internal fun uniqueRunPrefix(runsDir: File, producerId: String, at: Instant): String {
            val base = "$producerId-${runStampFormat.format(at)}"
            var candidate = base
            var n = 2
            while (File(runsDir, "$candidate.json").exists()) candidate = "$base-${n++}"
            return candidate
        }
    }
}
