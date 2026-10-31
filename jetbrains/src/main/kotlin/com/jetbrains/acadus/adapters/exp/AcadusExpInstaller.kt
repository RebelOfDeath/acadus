package com.jetbrains.acadus.adapters.exp

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.configurations.PathEnvironmentVariableUtil
import com.intellij.execution.process.CapturingProcessHandler
import com.intellij.execution.process.ProcessEvent
import com.intellij.execution.process.ProcessListener
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.Task
import com.intellij.openapi.project.Project
import com.intellij.openapi.util.Key
import com.jetbrains.acadus.ui.AcadusNotifications
import java.io.File

/**
 * Installs acadus-exp with `uv tool install` when uv is available, in a background task whose
 * output goes to the progress text and, at the end, to a notification. Without uv the caller
 * shows [AcadusExpCli.INSTALL_COMMAND] instead. It never changes a setting.
 */
object AcadusExpInstaller {

    /** uv on the login shell's PATH, then where its installer puts it. */
    fun findUv(): String? {
        PathEnvironmentVariableUtil.findInPath("uv")?.let { return it.path }
        val home = System.getProperty("user.home")
        return listOf(".local/bin/uv", ".cargo/bin/uv").map { File(home, it) }.firstOrNull { it.canExecute() }?.path
    }

    class Outcome(val exitCode: Int, val output: String, val timedOut: Boolean = false) {
        val ok: Boolean get() = exitCode == 0 && !timedOut
    }

    /** Runs `uv tool install` and returns what it printed; [onLine] sees each line as it comes. */
    fun runInstall(uv: String, indicator: ProgressIndicator?, onLine: (String) -> Unit = {}): Outcome {
        val cmd = GeneralCommandLine(uv, "tool", "install", AcadusExpCli.INSTALL_URL)
            .withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)
            .withRedirectErrorStream(true)
        return try {
            val handler = CapturingProcessHandler(cmd)
            handler.addProcessListener(object : ProcessListener {
                override fun onTextAvailable(event: ProcessEvent, outputType: Key<*>) {
                    event.text.lineSequence().map { it.trim() }.filter { it.isNotEmpty() }.forEach(onLine)
                }
            })
            val out = if (indicator != null) handler.runProcessWithProgressIndicator(indicator, INSTALL_TIMEOUT_MS, true) else handler.runProcess(INSTALL_TIMEOUT_MS, true)
            Outcome(out.exitCode, (out.stdout + out.stderr).trim(), out.isTimeout)
        } catch (e: com.intellij.execution.ExecutionException) {
            Outcome(-1, "uv could not start: ${e.message}")
        }
    }

    /** Starts the install as a background task. [onDone] runs on a pooled thread with the outcome. */
    fun installInBackground(project: Project, uv: String, onDone: (Outcome) -> Unit = {}) {
        object : Task.Backgroundable(project, "Installing acadus-exp", true) {
            override fun run(indicator: ProgressIndicator) {
                indicator.text = "uv tool install acadus-exp"
                val outcome = runInstall(uv, indicator) { indicator.text2 = it.take(120) }
                AcadusNotifications.notifyAcadusExpInstalled(project, outcome)
                onDone(outcome)
            }
        }.queue()
    }

    private const val INSTALL_TIMEOUT_MS = 10 * 60 * 1000
}
