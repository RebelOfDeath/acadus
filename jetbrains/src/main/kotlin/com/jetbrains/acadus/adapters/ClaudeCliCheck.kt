package com.jetbrains.acadus.adapters

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.CapturingProcessHandler

/**
 * Checks whether the configured `claude` CLI is not just installed but actually usable, since the
 * AI rewrite and ARS citation-checking backends both default to it (see
 * [com.jetbrains.acadus.settings.AcadusSettings]) with no other preflight validation. A `--version`
 * check alone would miss the far more common failure: the binary is on PATH but the user is logged
 * out or hasn't accepted terms, in which case every rewrite/citation-check call silently degrades
 * (see [com.jetbrains.acadus.adapters.ai.ClaudeCliBackend]) instead of telling the user why. So this
 * follows up with a real headless round trip through the same invocation path those backends use.
 */
object ClaudeCliCheck {

    data class Result(val ok: Boolean, val detail: String)

    private const val VERSION_TIMEOUT_MS = 5_000
    private const val PROBE_TIMEOUT_MS = 60_000

    fun validate(executablePath: String): Result {
        val executable = executablePath.ifBlank { "claude" }

        val version = try {
            val cmd = GeneralCommandLine(executable, "--version")
                .withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)
            val output = CapturingProcessHandler(cmd).runProcess(VERSION_TIMEOUT_MS)
            val firstLine = output.stdout.lineSequence().firstOrNull { it.isNotBlank() }
                ?: output.stderr.lineSequence().firstOrNull { it.isNotBlank() }
            if (output.exitCode != 0 || firstLine == null) {
                return Result(false, "$executable not found on PATH")
            }
            firstLine.trim()
        } catch (e: Exception) {
            return Result(false, "$executable not found on PATH")
        }

        return try {
            val cmd = ClaudeCli.buildCommand(executable, "Reply with the single word OK and nothing else.")
            val output = CapturingProcessHandler(cmd).runProcess(PROBE_TIMEOUT_MS)
            if (output.isTimeout) {
                return Result(false, "$version, but a headless call timed out after ${PROBE_TIMEOUT_MS / 1000}s")
            }
            if (output.exitCode != 0) {
                val detail = output.stderr.ifBlank { output.stdout }.take(200)
                return Result(false, "$version, but a headless call failed (exit ${output.exitCode}): $detail")
            }
            val envelope = ClaudeCli.parse(output)
                ?: return Result(false, "$version, but returned an unparseable response: ${output.stdout.take(200)}")
            if (envelope.isError) {
                return Result(false, "$version, but returned an error: ${envelope.result.ifBlank { "unknown error" }.take(200)}")
            }
            Result(true, "$version, and a headless call succeeded")
        } catch (e: Exception) {
            Result(false, "$version, but a headless call could not be run: ${e.message}")
        }
    }
}
