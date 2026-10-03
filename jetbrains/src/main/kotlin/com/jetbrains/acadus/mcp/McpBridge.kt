package com.jetbrains.acadus.mcp

import com.intellij.mcpserver.McpExpectedError
import com.intellij.mcpserver.project
import com.intellij.mcpserver.util.checkUserConfirmationIfNeeded
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.progress.coroutineToIndicator
import com.intellij.openapi.project.Project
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
 * Asks the user before an agent runs code or reaches outside the project, through the MCP
 * Server plugin's own prompt so it honors the same "brave mode" switch as its terminal tool.
 */
internal suspend fun confirmWithUser(title: String, details: String) {
    checkUserConfirmationIfNeeded(title, details, currentCoroutineContext().project)
}

private suspend fun <T> translateErrors(block: suspend () -> T): T = try {
    block()
} catch (e: AcadusToolException) {
    throw McpExpectedError(e.message ?: "Acadus operation failed")
} catch (e: ManifestWriteService.ManifestUnreadableException) {
    throw McpExpectedError("The manifest could not be updated: ${e.message}. Fix .acadus/manifest.yaml and retry.")
}
