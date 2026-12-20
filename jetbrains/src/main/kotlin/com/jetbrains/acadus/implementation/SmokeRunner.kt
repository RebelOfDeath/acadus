package com.jetbrains.acadus.implementation

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.CapturingProcessHandler
import com.intellij.openapi.components.service
import com.intellij.openapi.progress.EmptyProgressIndicator
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.adapters.ExecutionService
import com.jetbrains.acadus.adapters.RunRequest
import com.jetbrains.acadus.adapters.exp.AcadusExpRunner
import com.jetbrains.acadus.model.Producer
import com.jetbrains.acadus.settings.AcadusSettings
import com.jetbrains.acadus.settings.RunnerKind
import java.io.File

/** How the smoke run ended: [passed], the run's id when one was created, and a line for the record. */
data class SmokeResult(val passed: Boolean, val runId: String?, val message: String?)

/**
 * Runs the plan's smoke configuration in the implementation's worktree. Tests replace it with a
 * fake; the default runs the producer through the selected runner on the default target.
 */
fun interface SmokeRunner {
    fun run(worktree: File, producer: Producer, smoke: SmokeConfig, indicator: ProgressIndicator?): SmokeResult
}

/**
 * Runs the smoke configuration the way the project's runner setting says, on the worktree.
 *
 * - `acadus-exp`: [AcadusExpRunner] with the worktree as its root, on the plan's target (or the
 *   producer's, or acadus-exp's default) and with the plan's parameters. The message is the run id.
 * - `built-in`: the built-in runner is tied to the open project, so a worktree run uses the same
 *   rules in a small local run: Python scripts only, no parameters, no seed. A configuration it
 *   cannot run is a failed check with the reason, never a crash. It runs the script with the
 *   project's interpreter (or `python3`) and `ACADUS_PROJECT_ROOT` set to the worktree, so a script
 *   that uses `acadus_exp.artifact` writes its record under the worktree; the message names that
 *   record's run id when there is one. This run keeps no fingerprinted record of its own.
 *
 * The runner never changes on its own: a missing acadus-exp fails the check and says so.
 */
class RunnerSmokeRunner(private val project: Project) : SmokeRunner {

    override fun run(worktree: File, producer: Producer, smoke: SmokeConfig, indicator: ProgressIndicator?): SmokeResult {
        val progress = indicator ?: EmptyProgressIndicator()
        return when (project.service<ExecutionService>().runnerKind()) {
            RunnerKind.BUILT_IN -> builtIn(worktree, producer, smoke, progress)
            else -> {
                val result = AcadusExpRunner(project, worktree).run(RunRequest(producer, smoke.target, smoke.params), progress)
                val ok = result.exitCode == 0 && !result.cancelled && !result.timedOut && result.failureCode == null
                if (ok) SmokeResult(true, result.runId, result.runId ?: "acadus-exp")
                else SmokeResult(false, result.runId, describe(result.runId, result.stderr.ifBlank { result.failureCode ?: "exit code ${result.exitCode}" }))
            }
        }
    }

    private fun builtIn(worktree: File, producer: Producer, smoke: SmokeConfig, indicator: ProgressIndicator): SmokeResult {
        if (!producer.runsOnBuiltIn) {
            return SmokeResult(false, null, "The built-in runner runs Python scripts only, and '${producer.id}' runs a ${producer.runKind} command. Select acadus-exp as the runner in Settings > Tools > Acadus.")
        }
        if (smoke.params.isNotEmpty()) {
            return SmokeResult(false, null, "The built-in runner does not take parameters, and the plan's smoke configuration has ${smoke.params.keys.joinToString(", ")}. Select acadus-exp as the runner in Settings > Tools > Acadus, or remove the parameters from the plan.")
        }
        val interpreter = (if (producer.interpreter != "project") producer.interpreter.takeIf { File(it).exists() } else project.service<ExecutionService>().configuredInterpreter(producer))
            ?: listOf("python3", "python").firstOrNull { runCatching { ProcessBuilder(it, "--version").start().waitFor() == 0 }.getOrDefault(false) }
            ?: return SmokeResult(false, null, "No Python interpreter was found for the built-in runner.")
        val script = File(producer.script).takeIf { it.isAbsolute } ?: File(worktree, producer.script)
        if (!script.isFile) return SmokeResult(false, null, "The script ${producer.script} of '${producer.id}' does not exist in the worktree.")
        val workDir = producer.cwd?.takeIf { it.isNotBlank() }?.let { File(worktree, it) } ?: worktree
        val startedAt = System.currentTimeMillis()
        val cmd = GeneralCommandLine(listOf(interpreter, script.path) + producer.args)
            .withWorkDirectory(workDir)
            .withEnvironment(producer.env)
            .withEnvironment(ExecutionService.PROJECT_ROOT_ENV, worktree.path)
            .withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)
        val limitMs = AcadusSettings.getInstance().state.executionTimeoutSeconds.coerceAtLeast(1) * 1_000
        val output = try {
            CapturingProcessHandler(cmd).runProcessWithProgressIndicator(indicator, limitMs, true)
        } catch (e: Exception) {
            return SmokeResult(false, null, "The smoke run could not start: ${e.message}")
        }
        val runId = File(worktree, ".acadus/runs").listFiles { f -> f.name.endsWith(".json") && f.lastModified() >= startedAt - 1000 && f.name.startsWith(producer.id) }
            ?.maxByOrNull { it.lastModified() }?.nameWithoutExtension
        return when {
            output.isCancelled -> SmokeResult(false, runId, "The smoke run was cancelled.")
            output.isTimeout -> SmokeResult(false, runId, "The smoke run did not finish in ${limitMs / 1000} s (the execution timeout).")
            output.exitCode == 0 -> SmokeResult(true, runId, runId ?: "built-in runner, exit code 0, no run record")
            else -> SmokeResult(false, runId, describe(runId, output.stderr.trim().lines().lastOrNull { it.isNotBlank() } ?: "exit code ${output.exitCode}"))
        }
    }

    private fun describe(runId: String?, reason: String) = (runId?.let { "run $it: " } ?: "") + reason.trim().lines().lastOrNull { it.isNotBlank() }.orEmpty().take(500)
}
