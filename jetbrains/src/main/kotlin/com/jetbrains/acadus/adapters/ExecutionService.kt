package com.jetbrains.acadus.adapters

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.CapturingProcessHandler
import com.intellij.openapi.components.Service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.intellij.openapi.projectRoots.Sdk
import com.intellij.openapi.roots.ProjectRootManager
import com.jetbrains.acadus.model.ExecutionResult
import java.io.File

@Service(Service.Level.PROJECT)
open class ExecutionService(private val project: Project) {

    private val timeoutMs = 300_000L

    open fun runScript(script: String, indicator: ProgressIndicator): ExecutionResult {
        val basePath = project.basePath ?: return ExecutionResult(1, "", "No project base path", 0)

        val interpreter = resolveInterpreter()
            ?: return ExecutionResult(1, "", "No Python interpreter configured", 0)

        val commandLine = GeneralCommandLine(interpreter, script)
            .withWorkDirectory(basePath)
            .withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)

        indicator.text = "Running $script..."

        val startTime = System.currentTimeMillis()
        return try {
            val handler = CapturingProcessHandler(commandLine)
            val output = handler.runProcessWithProgressIndicator(indicator, timeoutMs.toInt(), true)

            val duration = System.currentTimeMillis() - startTime
            val result = ExecutionResult(
                exitCode = output.exitCode,
                stdout = output.stdout,
                stderr = output.stderr,
                durationMs = duration
            )

            writeRunLog(script, result)
            result
        } catch (e: Exception) {
            val duration = System.currentTimeMillis() - startTime
            ExecutionResult(1, "", "Execution failed: ${e.message}", duration)
        }
    }

    private fun resolveInterpreter(): String? {
        val sdk: Sdk? = ProjectRootManager.getInstance(project).projectSdk
        if (sdk != null) {
            val homePath = sdk.homePath
            if (homePath != null && File(homePath).exists()) {
                return homePath
            }
        }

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

    private fun writeRunLog(script: String, result: ExecutionResult) {
        val basePath = project.basePath ?: return
        val runsDir = File(basePath, ".acadus/runs")
        runsDir.mkdirs()

        val timestamp = java.time.Instant.now().toString().replace(":", "-").take(19)
        val prefix = script.replace("/", "_").removeSuffix(".py")

        if (result.stdout.isNotEmpty()) {
            File(runsDir, "$prefix-$timestamp.out").writeText(result.stdout)
        }
        if (result.stderr.isNotEmpty()) {
            File(runsDir, "$prefix-$timestamp.err").writeText(result.stderr)
        }
    }
}
