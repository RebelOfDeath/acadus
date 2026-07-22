package com.jetbrains.acadus.adapters

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.CapturingProcessHandler
import com.intellij.openapi.components.Service
import com.intellij.openapi.diagnostic.thisLogger
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.model.CitationReport
import com.jetbrains.acadus.model.UnresolvedCitation
import com.jetbrains.acadus.settings.AcadusSettings
import com.jetbrains.acadus.settings.ArsMode
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

@Service(Service.Level.PROJECT)
class ArsAdapter(private val project: Project) {

    // N10: versioned JSON output contract that ARS scripts can emit via --json
    @Serializable
    private data class ArsJsonReport(
        val version: Int = 1,
        val checked: Int = 0,
        val unresolved: List<ArsUnresolved> = emptyList(),
        val warnings: List<String> = emptyList()
    )

    @Serializable
    private data class ArsUnresolved(
        val key: String,
        val reason: String = "not found"
    )

    private val json = Json { ignoreUnknownKeys = true }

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
            ArsMode.OFF -> CitationReport(0, emptyList(), raw = "ARS is not configured")
            ArsMode.CLAUDE_CLI -> checkViaCli(bibPath, settings.arsExecutablePath, indicator)
            ArsMode.LOCAL_SCRIPTS -> checkViaLocalScripts(bibPath, settings.arsCheckoutPath, indicator)
        }
    }

    private fun checkViaCli(bibPath: String, cliPath: String, indicator: ProgressIndicator): CitationReport {
        val basePath = project.basePath ?: return CitationReport(0, emptyList(), raw = "No project path")
        indicator.text = "Checking citations via ARS..."
        return try {
            // /ars-citation-check triggers the academic-paper skill in citation-check mode; it takes no
            // formal arguments, so the bib path and desired output shape are spelled out in plain language.
            // Invoked headlessly via `claude -p` — without -p this launches an interactive session instead.
            val prompt = "/ars-citation-check\n\n" +
                "Check citations against the bibliography at $bibPath. " +
                "Reply with only a single JSON object matching " +
                "{\"version\":1,\"checked\":<int>,\"unresolved\":[{\"key\":\"...\",\"reason\":\"...\"}],\"warnings\":[...]}."
            val cmd = ClaudeCli.buildCommand(cliPath, prompt, workDirectory = basePath)
            val out = CapturingProcessHandler(cmd).runProcessWithProgressIndicator(indicator, 120_000, true)

            val envelope = ClaudeCli.parse(out)
            if (envelope == null || envelope.isError) {
                val detail = envelope?.result?.ifBlank { null } ?: out.stderr.ifBlank { out.stdout }
                return CitationReport(0, emptyList(), raw = "ARS check failed: $detail")
            }

            tryParseJson(envelope.result) ?: parseCitationOutputLegacy(envelope.result, "")
        } catch (e: Exception) {
            thisLogger().warn("ARS CLI check failed", e)
            CitationReport(0, emptyList(), raw = "ARS check failed: ${e.message}")
        }
    }

    private fun checkViaLocalScripts(bibPath: String, checkoutPath: String, indicator: ProgressIndicator): CitationReport {
        val basePath = project.basePath ?: return CitationReport(0, emptyList(), raw = "No project path")
        indicator.text = "Checking citations via ARS scripts..."
        return try {
            val scriptPath = "$checkoutPath/scripts/verify_passport.py"
            // N10: try --json first
            val cmdJson = GeneralCommandLine("python3", scriptPath, "--json", bibPath)
                .withWorkDirectory(basePath)
                .withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)
            val outJson = CapturingProcessHandler(cmdJson).runProcessWithProgressIndicator(indicator, 120_000, true)
            val parsed = tryParseJson(outJson.stdout)
            if (parsed != null) return parsed

            val cmd = GeneralCommandLine("python3", scriptPath, bibPath)
                .withWorkDirectory(basePath)
                .withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE)
            val out = CapturingProcessHandler(cmd).runProcessWithProgressIndicator(indicator, 120_000, true)
            parseCitationOutputLegacy(out.stdout, out.stderr)
        } catch (e: Exception) {
            thisLogger().warn("ARS local scripts check failed", e)
            CitationReport(0, emptyList(), raw = "ARS check failed: ${e.message}")
        }
    }

    // N10: parse the versioned JSON protocol
    private fun tryParseJson(stdout: String): CitationReport? {
        val trimmed = stdout.trim()
        if (!trimmed.startsWith("{")) return null
        return runCatching {
            val report = json.decodeFromString<ArsJsonReport>(trimmed)
            CitationReport(
                checked = report.checked,
                unresolved = report.unresolved.map { it.key },
                unresolvedDetails = report.unresolved.map { UnresolvedCitation(it.key, it.reason) },
                warnings = report.warnings,
                raw = trimmed
            )
        }.getOrNull()
    }

    // Legacy grep-based fallback
    private fun parseCitationOutputLegacy(stdout: String, stderr: String): CitationReport {
        val lines = stdout.lines().filter { it.isNotBlank() }
        val unresolved = lines
            .filter { it.contains("UNRESOLVED", ignoreCase = true) || it.contains("NOT FOUND", ignoreCase = true) }
            .map { it.trim() }
        return CitationReport(
            checked = lines.size,
            unresolved = unresolved,
            raw = if (stderr.isNotBlank()) "$stdout\n---\n$stderr" else stdout
        )
    }
}
