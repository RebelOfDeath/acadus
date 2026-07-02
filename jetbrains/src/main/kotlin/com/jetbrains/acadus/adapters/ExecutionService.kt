package com.jetbrains.acadus.adapters

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.CapturingProcessHandler
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.module.ModuleUtil
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.intellij.openapi.projectRoots.Sdk
import com.intellij.openapi.roots.ProjectRootManager
import com.intellij.openapi.vfs.LocalFileSystem
import com.jetbrains.acadus.engine.ProvenanceGraphService
import com.jetbrains.acadus.model.ExecutionResult
import com.jetbrains.acadus.model.Producer
import com.jetbrains.acadus.model.RunRecord
import com.jetbrains.acadus.settings.AcadusSettings
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.time.Instant

@Service(Service.Level.PROJECT)
open class ExecutionService(private val project: Project) {

    private val json = Json { prettyPrint = true }

    open fun runScript(script: String, indicator: ProgressIndicator): ExecutionResult {
        val basePath = project.basePath ?: return ExecutionResult(1, "", "No project base path", 0)

        val interpreter = resolveInterpreter(null)
            ?: return ExecutionResult(1, "", "No Python interpreter configured", 0)

        val timeoutMs = AcadusSettings.getInstance().state.executionTimeoutSeconds * 1_000L

        val commandLine = GeneralCommandLine(interpreter, script)
            .withWorkDirectory(basePath)
            .withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)

        indicator.text = "Running $script..."

        val startTime = System.currentTimeMillis()
        return try {
            val handler = CapturingProcessHandler(commandLine)
            val output = handler.runProcessWithProgressIndicator(indicator, timeoutMs.toInt(), true)
            val duration = System.currentTimeMillis() - startTime

            // Look up the producer id for this script to write a proper run record.
            val graphService = project.service<ProvenanceGraphService>()
            val producer = graphService.graph().producers.firstOrNull { it.script == script }

            val (stdoutPath, stderrPath) = writeRunRecord(
                producerId = producer?.id ?: script.replace("/", "_").removeSuffix(".py"),
                script = script,
                inputs = producer?.inputs ?: emptyList(),
                artifacts = producer?.artifacts ?: emptyList(),
                exitCode = output.exitCode,
                durationMs = duration,
                stdout = output.stdout,
                stderr = output.stderr
            )

            ExecutionResult(
                exitCode = output.exitCode,
                stdout = output.stdout,
                stderr = output.stderr,
                durationMs = duration,
                stdoutFilePath = stdoutPath,
                stderrFilePath = stderrPath
            )
        } catch (e: Exception) {
            val duration = System.currentTimeMillis() - startTime
            ExecutionResult(1, "", "Execution failed: ${e.message}", duration)
        }
    }

    /**
     * D4: producer-aware execution. Uses the producer's declared interpreter if set,
     * honours the configured timeout, and passes script as the only argument.
     * Falls back to the string overload when interpreter is "project" (default) so that
     * test fakes that override [runScript(String, ProgressIndicator)] still intercept calls.
     */
    open fun runScript(producer: Producer, indicator: ProgressIndicator): ExecutionResult {
        if (producer.interpreter == "project") {
            return runScript(producer.script, indicator)
        }

        val basePath = project.basePath ?: return ExecutionResult(1, "", "No project base path", 0)
        val interpreterPath = producer.interpreter
        if (!java.io.File(interpreterPath).exists()) {
            return ExecutionResult(1, "", "Interpreter not found: $interpreterPath", 0)
        }

        val timeoutMs = AcadusSettings.getInstance().state.executionTimeoutSeconds * 1_000L
        val workDir = if (!producer.cwd.isNullOrBlank()) "$basePath/${producer.cwd}" else basePath
        val commandLine = GeneralCommandLine(
            listOf(interpreterPath, producer.script) + producer.args
        )
            .withWorkDirectory(workDir)
            .withEnvironment(producer.env)
            .withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)

        indicator.text = "Running ${producer.script}..."

        val startTime = System.currentTimeMillis()
        return try {
            val handler = CapturingProcessHandler(commandLine)
            val output = handler.runProcessWithProgressIndicator(indicator, timeoutMs.toInt(), true)
            val duration = System.currentTimeMillis() - startTime

            val (stdoutPath, stderrPath) = writeRunRecord(
                producerId = producer.id,
                script = producer.script,
                inputs = producer.inputs,
                artifacts = producer.artifacts,
                exitCode = output.exitCode,
                durationMs = duration,
                stdout = output.stdout,
                stderr = output.stderr
            )

            ExecutionResult(
                exitCode = output.exitCode,
                stdout = output.stdout,
                stderr = output.stderr,
                durationMs = duration,
                stdoutFilePath = stdoutPath,
                stderrFilePath = stderrPath
            )
        } catch (e: Exception) {
            ExecutionResult(1, "", "Execution failed: ${e.message}", System.currentTimeMillis() - startTime)
        }
    }

    private fun resolveInterpreter(producer: Producer?): String? {
        // (a) Producer-declared interpreter path
        if (producer != null && producer.interpreter != "project") {
            val interpreterFile = File(producer.interpreter)
            if (interpreterFile.exists()) return producer.interpreter
        }

        // (b) N9: Module-level Python SDK — matters in multi-module projects
        if (producer != null) {
            val scriptPath = "${project.basePath}/${producer.script}"
            val scriptVf = LocalFileSystem.getInstance().findFileByPath(scriptPath)
            if (scriptVf != null) {
                val module = ReadAction.compute<com.intellij.openapi.module.Module?, Exception> {
                    ModuleUtil.findModuleForFile(scriptVf, project)
                }
                if (module != null) {
                    val moduleSdk = runCatching {
                        com.jetbrains.python.sdk.PythonSdkUtil.findPythonSdk(module)
                    }.getOrNull()
                    val home = moduleSdk?.homePath
                    if (home != null && File(home).exists()) return home
                }
            }
        }

        // (c) Project SDK
        val sdk: Sdk? = ProjectRootManager.getInstance(project).projectSdk
        if (sdk != null) {
            val homePath = sdk.homePath
            if (homePath != null && File(homePath).exists()) return homePath
        }

        // (c) PATH fallback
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
        producerId: String,
        script: String,
        inputs: List<String>,
        artifacts: List<com.jetbrains.acadus.model.ArtifactDecl>,
        exitCode: Int,
        durationMs: Long,
        stdout: String,
        stderr: String
    ): Pair<String?, String?> {
        val basePath = project.basePath ?: return Pair(null, null)
        val runsDir = File(basePath, ".acadus/runs")
        runsDir.mkdirs()

        val timestamp = Instant.now().toString().replace(":", "-").take(19)
        val prefix = producerId

        val stdoutPath = if (stdout.isNotEmpty()) {
            val f = File(runsDir, "$prefix-$timestamp.out")
            f.writeText(stdout)
            f.absolutePath
        } else null

        val stderrPath = if (stderr.isNotEmpty()) {
            val f = File(runsDir, "$prefix-$timestamp.err")
            f.writeText(stderr)
            f.absolutePath
        } else null

        val record = RunRecord(
            producerId = producerId,
            script = script,
            inputs = inputs,
            artifacts = artifacts,
            exitCode = exitCode,
            timestamp = Instant.now().toString(),
            durationMs = durationMs,
            stdoutFile = stdoutPath?.let { File(it).name },
            stderrFile = stderrPath?.let { File(it).name }
        )

        try {
            File(runsDir, "$prefix-$timestamp.json").writeText(json.encodeToString(record))
        } catch (_: Exception) {
        }

        return Pair(stdoutPath, stderrPath)
    }
}
