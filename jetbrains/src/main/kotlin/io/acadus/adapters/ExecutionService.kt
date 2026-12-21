package io.acadus.adapters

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
import io.acadus.engine.FingerprintService
import io.acadus.engine.PythonSupport
import io.acadus.model.ArtifactDecl
import io.acadus.model.ExecutionResult
import io.acadus.model.Producer
import io.acadus.model.EnvSignature
import io.acadus.model.EnvironmentIdentity
import io.acadus.model.RunRecord
import io.acadus.model.RunRecords
import io.acadus.model.RunState
import io.acadus.model.StateEntry
import io.acadus.engine.runformat.sha256Hash
import io.acadus.adapters.exp.AcadusExpRunner
import io.acadus.settings.AcadusRunnerSettings
import io.acadus.settings.AcadusSettings
import io.acadus.settings.AcadusWorkspaceSettings
import io.acadus.settings.RunnerKind
import java.io.File
import java.util.concurrent.CancellationException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.locks.ReentrantLock
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

@Service(Service.Level.PROJECT)
open class ExecutionService(private val project: Project) {

    /**
     * Runs [producer] through the runner the setting names, on the target last chosen for it (or
     * the producer's or acadus-exp's default). The entry point of propagation; tests replace it.
     */
    open fun runScript(producer: Producer, indicator: ProgressIndicator): ExecutionResult =
        runProducer(RunRequest(producer, target = AcadusWorkspaceSettings.getInstance(project).lastTarget(producer.id)), indicator)

    /** The runner this project uses now (`acadus-exp` or `built-in`), from the settings. */
    fun runnerKind(): String = AcadusRunnerSettings.getInstance(project).runner()

    /**
     * The runner the setting names. It never changes on its own: when acadus-exp is selected and
     * missing, the run fails with [ExecutionResult.ACADUS_EXP_MISSING] and the person decides.
     */
    fun runner(): ProducerRunner =
        if (runnerKind() == RunnerKind.BUILT_IN) BuiltInRunner(this) else AcadusExpRunner(project)

    open fun runProducer(request: RunRequest, indicator: ProgressIndicator): ExecutionResult = runner().run(request, indicator)

    /**
     * Runs the producer's script with its declared `args`, `env`, and `cwd`, under the producer's
     * own interpreter when it names one and otherwise the one [configuredInterpreter] finds.
     * Default-interpreter producers used to go through a script-only path that dropped `args`,
     * `env`, and `cwd`. A producer that is not a Python script, and a request with parameters,
     * are refused with a message that points to acadus-exp.
     */
    internal fun runBuiltIn(request: RunRequest, indicator: ProgressIndicator): ExecutionResult {
        val producer = request.producer
        if (!producer.runsOnBuiltIn) {
            return ExecutionResult(
                1, "",
                producer.builtInRefusal(),
                0, runner = RunRecords.BUILT_IN, failureCode = "not-supported"
            )
        }
        if (request.params.isNotEmpty() || request.seed != null) {
            return ExecutionResult(
                1, "",
                "The built-in runner does not take parameters or a seed. Select acadus-exp as the runner in Settings > Tools > Acadus.",
                0, runner = RunRecords.BUILT_IN, failureCode = "not-supported"
            )
        }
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
        val command = listOf(interpreter, scriptFile.path) + producer.args
        val commandLine = GeneralCommandLine(command)
            .withWorkDirectory(workDir)
            .withEnvironment(producer.env)
            // Lets acadus-exp's artifact helper write its run record under this project's .acadus/,
            // whatever the working directory.
            .withEnvironment(PROJECT_ROOT_ENV, basePath)
            .withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)

        indicator.text = "Running ${producer.script}..."

        // One run of a producer at a time: two at once would read each other's half-written outputs.
        val lock = producerLocks.computeIfAbsent("$basePath\u0000${producer.id}") { ReentrantLock() }
        lock.lock()
        var reserved: Pair<File, String>? = null
        var running: RunRecord? = null
        var runsDirForRecord: File? = null
        return try {
            val startedAt = Instant.now()
            // The run's id is claimed before the process starts, so a concurrent run of another
            // project window (or acadus-exp) cannot take the same name.
            val runsDir = File(basePath, ".acadus/runs").also { it.mkdirs() }
            val prefix = uniqueRunPrefix(runsDir, producer.id, startedAt)
            reserved = runsDir to prefix
            runsDirForRecord = runsDir

            val fingerprints = FingerprintService(project)
            val environment = fingerprints.environmentIdentity(interpreter)
            val stamp = RunRecords.instant(startedAt)
            // The record says `running` from the moment the process starts, so a reader (and a run the
            // IDE did not live to finish) shows what was going on.
            running = RunRecord(
                producerId = producer.id,
                script = producer.script,
                inputs = producer.inputs,
                artifacts = producer.artifacts,
                exitCode = null,
                envSignature = signatureOf(environment),
                timestamp = stamp,
                runId = prefix,
                // The manifest's declaration as it stands for this run; an export reads it from here.
                tests = producer.tests,
                runner = RunRecords.BUILT_IN,
                state = RunState.RUNNING,
                stateHistory = listOf(StateEntry(RunState.RUNNING, stamp)),
                fingerprintVersion = FingerprintService.VERSION,
                command = command,
                cwd = workDir,
                hostName = hostName(),
                environmentIdentity = environment,
                startedAt = stamp
            )
            RunRecords.write(File(runsDir, "$prefix.json"), running)

            // The streams go straight into the log files: their bytes are exactly what the command wrote,
            // which is what the record's hashes are of.
            val outFile = File(runsDir, "$prefix.out")
            val errFile = File(runsDir, "$prefix.err")
            val builder = commandLine.toProcessBuilder()
                .redirectOutput(outFile)
                .redirectError(errFile)
            val process = builder.start()
            val handler = CapturingProcessHandler(process, commandLine.charset, commandLine.commandLineString)
            val output = handler.runProcessWithProgressIndicator(indicator, timeoutMs.toInt(), true)
            val endedAt = Instant.now()

            val written = finishRun(
                producer = producer,
                running = running,
                output = output,
                runsDir = runsDir,
                prefix = prefix,
                startedAt = startedAt,
                endedAt = endedAt,
                environment = environment
            )
            running = null

            ExecutionResult(
                exitCode = output.exitCode,
                stdout = written.stdout,
                stderr = written.stderr,
                durationMs = endedAt.toEpochMilli() - startedAt.toEpochMilli(),
                stdoutFilePath = written.stdoutPath,
                stderrFilePath = written.stderrPath,
                timedOut = output.isTimeout,
                cancelled = output.isCancelled,
                runId = prefix,
                runner = RunRecords.BUILT_IN
            )
        } catch (e: ProcessCanceledException) {
            failRunning(runsDirForRecord, running, RunState.CANCELLED)
            throw e
        } catch (e: CancellationException) {
            failRunning(runsDirForRecord, running, RunState.CANCELLED)
            throw e
        } catch (e: Exception) {
            failRunning(runsDirForRecord, running, RunState.FAILED)
            ExecutionResult(1, "", "Execution failed: ${e.message}", 0)
        } finally {
            // A placeholder nothing was written to (the run died first) is removed; readers skip empty ones meanwhile.
            reserved?.let { (dir, prefix) -> File(dir, "$prefix.json").takeIf { it.isFile && it.length() == 0L }?.delete() }
            lock.unlock()
        }
    }

    /**
     * A run that did not get to write its final record (the command could not start, or the run was
     * interrupted) ends `failed` or `cancelled` with what the `running` record already says, so
     * that no record stays `running` for a run that is over. Best effort.
     */
    private fun failRunning(runsDir: File?, running: RunRecord?, state: String) {
        if (runsDir == null || running == null) return
        try {
            val ended = RunRecords.transition(running, state, Instant.now(), exitCode = null, cancelled = state == RunState.CANCELLED)
            RunRecords.write(File(runsDir, "${running.runId}.json"), ended)
            // The streams of a run that never ran are empty or partial; the record does not point at them.
            for (ext in listOf("out", "err")) File(runsDir, "${running.runId}.$ext").takeIf { it.length() == 0L }?.delete()
        } catch (_: Exception) {
        }
    }

    private fun signatureOf(environment: EnvironmentIdentity): EnvSignature {
        val pairs = environment.identity.split(';').mapNotNull { it.split('=', limit = 2).takeIf { p -> p.size == 2 } }.associate { it[0] to it[1] }
        return EnvSignature(
            pythonVersion = pairs["python"]?.takeIf { it != "unknown" },
            depsHash = pairs["lock"]
        )
    }

    private fun hostName(): String? =
        runCatching { java.net.InetAddress.getLocalHost().hostName }.getOrNull()?.takeIf { it.isNotBlank() }
            ?: System.getenv("HOSTNAME")?.takeIf { it.isNotBlank() }
            ?: System.getenv("COMPUTERNAME")?.takeIf { it.isNotBlank() }

    /**
     * The interpreter a producer runs under, from project configuration alone: its declared
     * `interpreter` path, else the Python SDK of the module holding its script (with the Python
     * plugin), else the project SDK when it is a Python one, else `.venv` or `venv` in the project
     * folder. Null when none is configured. Unlike [runScript], never probes PATH, so it is cheap
     * enough for staleness checks.
     */
    fun configuredInterpreter(producer: Producer): String? {
        if (producer.interpreter != "project") return producer.interpreter

        // N9: Module-level Python SDK, which matters in multi-module projects. Only with the Python plugin.
        val python = PythonSupport.find()
        val scriptVf = LocalFileSystem.getInstance().findFileByPath("${project.basePath}/${producer.script}")
        if (python != null && scriptVf != null) {
            val module = ReadAction.compute<com.intellij.openapi.module.Module?, Exception> {
                ModuleUtil.findModuleForFile(scriptVf, project)
            }
            if (module != null) {
                val home = python.sdkHome(module)
                if (home != null && File(home).exists()) return home
            }
        }

        // The project SDK of an IDE without Python is usually a JDK, which does not run scripts.
        val sdk: Sdk? = ProjectRootManager.getInstance(project).projectSdk?.takeIf { it.sdkType.name.startsWith("Python") }
        sdk?.homePath?.takeIf { File(it).exists() }?.let { return it }

        return virtualEnvInterpreter(project.basePath)
    }

    /** The interpreter in `.venv` or `venv` under [basePath], first one that exists; null when there is none. */
    internal fun virtualEnvInterpreter(basePath: String?): String? {
        if (basePath == null) return null
        val windows = System.getProperty("os.name").lowercase().startsWith("windows")
        for (folder in listOf(".venv", "venv")) {
            val candidate = if (windows) File(basePath, "$folder/Scripts/python.exe") else File(basePath, "$folder/bin/python")
            if (candidate.isFile) return candidate.path
        }
        return null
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

    private class WrittenRun(val stdout: String, val stderr: String, val stdoutPath: String?, val stderrPath: String?)

    /**
     * Takes the log files the command wrote (an empty one is removed, and the record names only a
     * stream that has bytes), hashes both streams, takes the fingerprint, and replaces the
     * reserved `<prefix>.json` with the finished record, atomically.
     */
    private fun finishRun(
        producer: Producer,
        running: RunRecord,
        output: ProcessOutput,
        runsDir: File,
        prefix: String,
        startedAt: Instant,
        endedAt: Instant,
        environment: EnvironmentIdentity
    ): WrittenRun {
        val outBytes = File(runsDir, "$prefix.out").takeIf { it.isFile }?.readBytes() ?: ByteArray(0)
        val errBytes = File(runsDir, "$prefix.err").takeIf { it.isFile }?.readBytes() ?: ByteArray(0)
        val stdoutPath = if (outBytes.isNotEmpty()) File(runsDir, "$prefix.out").absolutePath else null
        val stderrPath = if (errBytes.isNotEmpty()) File(runsDir, "$prefix.err").absolutePath else null
        if (stdoutPath == null) File(runsDir, "$prefix.out").delete()
        if (stderrPath == null) File(runsDir, "$prefix.err").delete()

        val after = fingerprintAfterRun(producer, startedAt.toEpochMilli(), environment)
        val state = when {
            output.isCancelled -> RunState.CANCELLED
            output.isTimeout || output.exitCode != 0 -> RunState.FAILED
            else -> RunState.FINISHED
        }
        val finished = RunRecords.transition(
            running.copy(
                durationMs = endedAt.toEpochMilli() - startedAt.toEpochMilli(),
                stdoutFile = stdoutPath?.let { File(it).name },
                stderrFile = stderrPath?.let { File(it).name },
                stdoutHash = sha256Hash(outBytes),
                stderrHash = sha256Hash(errBytes),
                inputsHash = after?.inputsHash,
                outputsHash = after?.outputsHash.orEmpty(),
                producedAtCommit = after?.commit,
                producedAt = after?.producedAt,
                producedDirty = after?.dirty ?: false,
                inGit = after?.inGit ?: true,
                repoRoot = after?.repoRoot,
                patchHash = after?.patchHash
            ),
            state, endedAt,
            exitCode = output.exitCode, timedOut = output.isTimeout, cancelled = output.isCancelled
        )
        try {
            RunRecords.write(File(runsDir, "$prefix.json"), finished)
        } catch (_: Exception) {
        }
        return WrittenRun(String(outBytes, Charsets.UTF_8), String(errBytes, Charsets.UTF_8), stdoutPath, stderrPath)
    }

    private data class AfterRun(
        val inputsHash: String,
        val outputsHash: Map<String, String>,
        val commit: String?,
        val producedAt: String,
        val dirty: Boolean,
        val inGit: Boolean,
        val repoRoot: String?,
        val patchHash: String?
    )

    /**
     * The fingerprint right after a run: the hash of what the producer reads, the hash of each output
     * the run wrote (a file last modified before the run started is not this run's, and has no
     * hash), and the commit and dirty flag of the git repository that holds the producer's script.
     * The files are refreshed first, since the script has just written them behind the IDE's back.
     * Null when it cannot be computed; the run record is then written without it and cannot be
     * exported. Cancellation is passed on.
     */
    private fun fingerprintAfterRun(producer: Producer, startedAtMs: Long, environment: EnvironmentIdentity): AfterRun? = try {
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
        val inputs = fingerprints.inputsHash(producer, environment)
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
                repoRoot = repoRootRelativeToProject(git.root, base),
                patchHash = git.patchHash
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
        /** Read by acadus-exp's artifact helper (`acadus_exp.artifact`) to find the project's .acadus/ directory. */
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
