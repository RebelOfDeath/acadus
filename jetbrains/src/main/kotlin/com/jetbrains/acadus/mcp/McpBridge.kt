package com.jetbrains.acadus.mcp

import com.intellij.mcpserver.McpExpectedError
import com.intellij.mcpserver.project
import com.intellij.openapi.application.EDT
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.coroutineToIndicator
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.MessageDialogBuilder
import com.intellij.platform.ide.progress.withBackgroundProgress
import com.jetbrains.acadus.engine.ManifestWriteService
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.withContext

// The only file that touches the MCP Server plugin's API besides the toolsets themselves. The
// *Ops classes stay plain blocking code over a Project, so tests can drive them directly.

/** Runs a quick, blocking Acadus operation off the EDT for the project the MCP call targets. */
internal suspend fun <T> acadusCall(block: (Project) -> T): T {
    val project = currentCoroutineContext().project
    return translateErrors { withContext(Dispatchers.IO) { block(project) } }
}

/**
 * Runs a long Acadus operation (script runs, compiles, git, Claude Code) under a cancellable
 * IDE progress bar, so the user sees what the agent started and can stop it. Cancelling the
 * MCP call cancels the indicator, which the underlying process runners honor.
 */
internal suspend fun <T> acadusTask(title: String, block: (Project, ProgressIndicator) -> T): T {
    val project = currentCoroutineContext().project
    return translateErrors {
        withBackgroundProgress(project, title) {
            coroutineToIndicator { indicator -> block(project, indicator) }
        }
    }
}

/**
 * Asks the user before an agent runs code or reaches outside the project, unless the MCP Server
 * plugin's "brave mode" (run without asking) is on, the same switch its terminal tool honors.
 * Declining fails the call with a message the agent sees.
 *
 * The plugin's own `checkUserConfirmationIfNeeded` cannot be called: it moved in 2026.3 into a
 * module that other plugins cannot load, so the prompt is Acadus's own.
 */
internal suspend fun confirmWithUser(title: String, details: String) {
    val project = currentCoroutineContext().project
    if (McpBraveMode.isOn()) return
    val allowed = withContext(Dispatchers.EDT) {
        MessageDialogBuilder.yesNo(title, details)
            .yesText("Allow")
            .noText("Deny")
            .asWarning()
            .ask(project)
    }
    if (!allowed) throw McpExpectedError("The user declined: ${title.removePrefix("Acadus: ")}.")
}

/**
 * Reads the MCP Server plugin's brave mode setting. Its shape differs between versions (a state
 * field up to 2026.2, an interface property from 2026.3), so it is read by name; when it cannot
 * be read the answer is false, and the user is asked.
 */
internal object McpBraveMode {
    fun isOn(): Boolean = runCatching {
        val settings = Class.forName("com.intellij.mcpserver.settings.McpServerSettings", true, McpExpectedError::class.java.classLoader)
            .getMethod("getInstance").invoke(null)
        val holder = settings.javaClass.methods.firstOrNull { it.name == "getEnableBraveMode" && it.parameterCount == 0 }
            ?.let { return@runCatching it.invoke(settings) as Boolean }
            ?: settings.javaClass.getMethod("getState").invoke(settings)
        holder.javaClass.getMethod("getEnableBraveMode").invoke(holder) as Boolean
    }.getOrDefault(false)
}

private suspend fun <T> translateErrors(block: suspend () -> T): T = try {
    block()
} catch (e: AcadusToolException) {
    throw McpExpectedError(e.message ?: "Acadus operation failed")
} catch (e: ManifestWriteService.ManifestUnreadableException) {
    throw McpExpectedError("The manifest could not be updated: ${e.message}. Fix .acadus/manifest.yaml and retry.")
}
