package com.jetbrains.acadus.adapters

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.CapturingProcessHandler
import com.intellij.openapi.components.Service
import com.intellij.openapi.diagnostic.thisLogger
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.model.CitationReport
import com.jetbrains.acadus.settings.AcadusSettings
import com.jetbrains.acadus.settings.ArsMode

@Service(Service.Level.PROJECT)
class ArsAdapter(private val project: Project) {

    fun isConfigured(): Boolean {
        val settings = AcadusSettings.getInstance().state
        return when (settings.arsMode) {
            ArsMode.OFF -> false
            ArsMode.CLAUDE_CLI -> settings.arsExecutablePath.isNotBlank()
            ArsMode.LOCAL_SCRIPTS -> settings.arsCheckoutPath.isNotBlank()
        }
    }

    fun checkCitations(bibPath: String, indicator: ProgressIndicator): CitationReport {
        val settings = AcadusSettings.getInstance().state

        return when (settings.arsMode) {
            ArsMode.OFF -> CitationReport(0, emptyList(), "ARS is not configured")
            ArsMode.CLAUDE_CLI -> checkViaCli(bibPath, settings.arsExecutablePath, indicator)
            ArsMode.LOCAL_SCRIPTS -> checkViaLocalScripts(bibPath, settings.arsCheckoutPath, indicator)
        }
    }

    private fun checkViaCli(bibPath: String, cliPath: String, indicator: ProgressIndicator): CitationReport {
        val basePath = project.basePath ?: return CitationReport(0, emptyList(), "No project path")

        indicator.text = "Checking citations via ARS..."

        return try {
            val commandLine = GeneralCommandLine(cliPath, "/ars-citation-check", bibPath)
                .withWorkDirectory(basePath)
                .withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)

            val handler = CapturingProcessHandler(commandLine)
            val output = handler.runProcessWithProgressIndicator(indicator, 120_000, true)

            parseCitationOutput(output.stdout, output.stderr)
        } catch (e: Exception) {
            thisLogger().warn("ARS CLI check failed", e)
            CitationReport(0, emptyList(), "ARS check failed: ${e.message}")
        }
    }

    private fun checkViaLocalScripts(bibPath: String, checkoutPath: String, indicator: ProgressIndicator): CitationReport {
        val basePath = project.basePath ?: return CitationReport(0, emptyList(), "No project path")

        indicator.text = "Checking citations via ARS scripts..."

        return try {
            val scriptPath = "$checkoutPath/scripts/verify_passport.py"
            val commandLine = GeneralCommandLine("python3", scriptPath, bibPath)
                .withWorkDirectory(basePath)
                .withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)

            val handler = CapturingProcessHandler(commandLine)
            val output = handler.runProcessWithProgressIndicator(indicator, 120_000, true)

            parseCitationOutput(output.stdout, output.stderr)
        } catch (e: Exception) {
            thisLogger().warn("ARS local scripts check failed", e)
            CitationReport(0, emptyList(), "ARS check failed: ${e.message}")
        }
    }

    private fun parseCitationOutput(stdout: String, stderr: String): CitationReport {
        val lines = stdout.lines().filter { it.isNotBlank() }
        val unresolved = lines.filter { it.contains("UNRESOLVED", ignoreCase = true) || it.contains("NOT FOUND", ignoreCase = true) }
            .map { it.trim() }
        val checked = lines.size

        return CitationReport(
            checked = checked,
            unresolved = unresolved,
            raw = if (stderr.isNotBlank()) "$stdout\n---\n$stderr" else stdout
        )
    }
}
