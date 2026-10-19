package com.jetbrains.acadus.adapters

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.CapturingProcessHandler
import com.intellij.execution.process.ProcessOutput
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.components.Service
import com.intellij.openapi.progress.ProcessCanceledException
import com.intellij.openapi.module.ModuleUtil
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.intellij.openapi.projectRoots.Sdk
import com.intellij.openapi.roots.ProjectRootManager
import com.intellij.openapi.vfs.LocalFileSystem
import com.jetbrains.acadus.engine.FingerprintService
import com.jetbrains.acadus.model.ArtifactDecl
import com.jetbrains.acadus.model.ExecutionResult
import com.jetbrains.acadus.model.Producer
import com.jetbrains.acadus.model.RunRecord
import com.jetbrains.acadus.settings.AcadusSettings
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.util.concurrent.CancellationException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.locks.ReentrantLock
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

@Service(Service.Level.PROJECT)
open class ExecutionService(private val project: Project) {

    private val json = Json { prettyPrint = true }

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

        // One run of a producer at a time: two at once would read each other's half-written outputs.
        val lock = producerLocks.computeIfAbsent("$basePath\u0000${producer.id}") { ReentrantLock() }
        lock.lock()
        var reserved: Pair<File, String>? = null
        return try {
            val startedAt = Instant.now()
            val startTime = System.currentTimeMillis()
            // The run's id is claimed before the process starts, so a concurrent run of another
            // project window (or the Python helper) cannot take the same name.
            val runsDir = File(basePath, ".acadus/runs").also { it.mkdirs() }
            val prefix = uniqueRunPrefix(runsDir, producer.id, startedAt)
            reserved = runsDir to prefix

            val handler = CapturingProcessHandler(commandLine)
            val output = handler.runProcessWithProgressIndicator(indicator, timeoutMs.toInt(), true)
            val duration = System.currentTimeMillis() - startTime

            val (stdoutPath, stderrPath) = writeRunRecord(
                producer = producer,
                output = output,
                durationMs = duration,
                runsDir = runsDir,
                prefix = prefix,
                startedAt = startedAt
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
        } catch (e: ProcessCanceledException) {
            throw e
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            ExecutionResult(1, "", "Execution failed: ${e.message}", 0)
        } finally {
            // A placeholder nothing was written to (the run died first) is removed; readers skip empty ones meanwhile.
            reserved?.let { (dir, prefix) -> File(dir, "$prefix.json").takeIf { it.isFile && it.length() == 0L }?.delete() }
            lock.unlock()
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
     * Writes .out/.err text files and overwrites the reserved `<prefix>.json` with the run record.
     * Returns (stdoutFilePath, stderrFilePath) — null if empty.
     */
    private fun writeRunRecord(
        producer: Producer,
        output: ProcessOutput,
        durationMs: Long,
        runsDir: File,
        prefix: String,
        startedAt: Instant
    ): Pair<String?, String?> {
        val producerId = producer.id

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

        val after = fingerprintAfterRun(producer, startedAt.toEpochMilli())
        val record = RunRecord(
            producerId = producerId,
            script = producer.script,
            inputs = producer.inputs,
            artifacts = producer.artifacts,
            exitCode = output.exitCode,
            timestamp = startedAt.toString(),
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
            inGit = after?.inGit ?: true,
            repoRoot = after?.repoRoot,
            // The manifest's declaration as it stands for this run; an export reads it from here.
            tests = producer.tests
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
        val inGit: Boolean,
        val repoRoot: String?
    )

    /**
     * The fingerprint right after a run: the hash of what the producer reads, the hash of each output
     * the run wrote (a file last modified before the run started is not this run's, and has no
     * hash), and the commit and dirty flag of the git repository that holds the producer's script.
     * The files are refreshed first, since the script has just written them behind the IDE's back.
     * Null when it cannot be computed; the run record is then written without it and cannot be
     * exported. Cancellation is passed on.
     */
    private fun fingerprintAfterRun(producer: Producer, startedAtMs: Long): AfterRun? = try {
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
        val inputs = fingerprints.inputsHash(producer)
        if (inputs.isEmpty() || basePath == null) null else {
            val base = File(basePath)
            val written = artifactsWrittenSince(base, producer.artifacts, startedAtMs)
            val script = File(producer.script).takeIf { it.isAbsolute } ?: File(base, producer.script)
            val ownFiles = (listOf(producer.script) + producer.inputs + producer.args.filter { a -> !a.startsWith("-") && File(base, a).exists() }).distinct()
            val git = GitHead.inspect(script, ownFiles, base)
            AfterRun(
                inputsHash = inputs,
                outputsHash = written.associate { it.id to fingerprints.outputHash(it) }.filterValues { it.isNotEmpty() },
                commit = git.commit,
                producedAt = Instant.now().toString(),
                dirty = git.dirty,
                inGit = git.inGit,
                repoRoot = repoRootRelativeToProject(git.root, base)
            )
        }
    } catch (e: ProcessCanceledException) {
        throw e
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        null
    }

    /** Where the script's repository is, relative to the project root, when it is not the project root's own repository; else null. */
    private fun repoRootRelativeToProject(root: File?, base: File): String? {
        if (root == null) return null
        val projectRepo = GitHead.repositoryRoot(base)
        if (projectRepo != null && projectRepo == root) return null
        val relative = runCatching { base.canonicalFile.toPath().relativize(root.toPath()).toString() }.getOrDefault(root.path)
        return relative.replace('\\', '/').ifEmpty { "." }
    }

    companion object {
        /** Read by python/acadus/artifact.py to find the project's .acadus/ directory. */
        const val PROJECT_ROOT_ENV = "ACADUS_PROJECT_ROOT"

        private val runStampFormat = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH-mm-ss-SSS").withZone(ZoneOffset.UTC)

        /**
         * `<producer>-<UTC time to the millisecond>`, plus a counter if a run of the same producer
         * already claimed that name, which it claims by creating the empty `.json`. Second-resolution
         * names let two quick runs overwrite each other's record and logs.
         */
        internal fun uniqueRunPrefix(runsDir: File, producerId: String, at: Instant): String {
            val base = "$producerId-${runStampFormat.format(at)}"
            var candidate = base
            var n = 2
            // createNewFile is atomic: the empty `.json` it leaves is the claim on the name, and the
            // run record overwrites it when the run ends.
            while (!File(runsDir, "$candidate.json").createNewFile()) candidate = "$base-${n++}"
            return candidate
        }

        /** The artifacts whose file was last modified at or after [startedAtMs]: the ones this run wrote. A missing file is not. */
        internal fun artifactsWrittenSince(base: File, artifacts: List<ArtifactDecl>, startedAtMs: Long): List<ArtifactDecl> =
            artifacts.filter { a ->
                val file = File(a.path).takeIf { it.isAbsolute } ?: File(base, a.path)
                file.isFile && file.lastModified() >= startedAtMs
            }

        private val producerLocks = ConcurrentHashMap<String, ReentrantLock>()
    }
}
