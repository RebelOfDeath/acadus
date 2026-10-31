package com.jetbrains.acadus.adapters

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.execution.process.CapturingProcessHandler
import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.diagnostic.thisLogger
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.agents.AgentCapability
import com.jetbrains.acadus.agents.AgentJob
import com.jetbrains.acadus.agents.AgentKind
import com.jetbrains.acadus.agents.AgentLimits
import com.jetbrains.acadus.agents.AgentOutput
import com.jetbrains.acadus.agents.AgentPermissions
import com.jetbrains.acadus.agents.AgentRole
import com.jetbrains.acadus.agents.AgentService
import com.jetbrains.acadus.agents.AgentStatus
import com.jetbrains.acadus.agents.PermissionProfile
import com.jetbrains.acadus.model.CitationReport
import com.jetbrains.acadus.model.UnresolvedCitation
import com.jetbrains.acadus.settings.AcadusSettings
import com.jetbrains.acadus.settings.ArsMode
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File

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

    private companion object {
        const val CLI_TIMEOUT_MS = 120_000L

        /** The shape of [ArsJsonReport] as the agent job layer checks it. `reason` and `warnings` may be missing. */
        const val REPORT_SCHEMA = """{"type":"object","required":["checked","unresolved"],"properties":{""" +
            """"version":{"type":"integer"},"checked":{"type":"integer"},""" +
            """"unresolved":{"type":"array","items":{"type":"object","required":["key"],"properties":{"key":{"type":"string"},"reason":{"type":"string"}}}},""" +
            """"warnings":{"type":"array","items":{"type":"string"}}}}"""
    }

    fun isConfigured(): Boolean {
        val settings = AcadusSettings.getInstance().state
        return when (settings.arsMode) {
            ArsMode.OFF -> false
            ArsMode.CLAUDE_CLI -> settings.arsExecutablePath.isNotBlank()
            ArsMode.LOCAL_SCRIPTS -> settings.arsCheckoutPath.isNotBlank()
        }
    }

    /**
     * Checks the manuscript's bibliography, the first `.bib` file the root document declares (see
     * [BibSyncService.bibliographyFiles]). Every way the check can fail to run comes back as
     * [CitationReport.failure], never as a report with zero unresolved citations.
     */
    fun checkProjectCitations(indicator: ProgressIndicator): CitationReport {
        if (!isConfigured()) return CitationReport.failed("ARS is not configured")
        val bib = project.service<BibSyncService>().bibliographyFiles().firstOrNull()
            ?: return CitationReport.failed(
                "No bibliography found. Declare the .bib file with \\bibliography{} or \\addbibresource{} in the root document."
            )
        return checkCitations(bib.path, indicator)
    }

    fun checkCitations(bibPath: String, indicator: ProgressIndicator): CitationReport {
        val settings = AcadusSettings.getInstance().state
        return when (settings.arsMode) {
            ArsMode.OFF -> CitationReport.failed("ARS is not configured")
            ArsMode.CLAUDE_CLI -> checkViaCli(bibPath, settings.arsExecutablePath, indicator)
            ArsMode.LOCAL_SCRIPTS -> checkViaLocalScripts(bibPath, settings.arsCheckoutPath, indicator)
        }
    }

    private fun checkViaCli(bibPath: String, cliPath: String, indicator: ProgressIndicator): CitationReport {
        val basePath = project.basePath ?: return CitationReport.failed("No project path")
        indicator.text = "Checking citations via ARS..."
        return try {
            // /ars-citation-check triggers the academic-paper skill in citation-check mode; it takes no
            // formal arguments, so the bib path and desired output shape are spelled out in plain language.
            // Invoked headlessly via `claude -p` — without -p this launches an interactive session instead.
            val prompt = "/ars-citation-check\n\n" +
                "Check citations against the bibliography at $bibPath. " +
                "Reply with only a single JSON object matching " +
                "{\"version\":1,\"checked\":<int>,\"unresolved\":[{\"key\":\"...\",\"reason\":\"...\"}],\"warnings\":[...]}."
            val result = project.service<AgentService>().run(
                AgentJob(
                    role = AgentRole.CITATION_CHECK,
                    kind = AgentKind.AGENTIC,
                    prompt = prompt,
                    workspace = File(basePath),
                    permissions = AgentPermissions(PermissionProfile.READ_ONLY),
                    output = AgentOutput.JsonSchema(REPORT_SCHEMA),
                    limits = AgentLimits(timeoutMs = CLI_TIMEOUT_MS),
                    needs = setOf(AgentCapability.CLAUDE_CODE_SKILLS),
                    executable = cliPath
                ),
                indicator
            )
            when (result.status) {
                AgentStatus.SUCCEEDED -> Unit
                AgentStatus.CANCELLED -> return CitationReport.failed("The citation check was cancelled.")
                AgentStatus.TIMED_OUT -> return CitationReport.failed("ARS did not answer within ${CLI_TIMEOUT_MS / 1000} seconds.")
                // The prompt asks for the JSON contract only. Anything else means the check didn't
                // happen as asked, and the line-counting legacy parser would pass it off as a result.
                AgentStatus.INVALID_OUTPUT ->
                    return CitationReport.failed("ARS replied without the expected JSON report:\n${result.text.take(500)}")
                AgentStatus.FAILED -> return CitationReport.failed("ARS check failed: ${result.error}")
            }

            tryParseJson(result.text)
                ?: CitationReport.failed("ARS replied without the expected JSON report:\n${result.text.take(500)}")
        } catch (e: Exception) {
            thisLogger().warn("ARS CLI check failed", e)
            CitationReport.failed("ARS check failed: ${e.message}")
        }
    }

    private fun checkViaLocalScripts(bibPath: String, checkoutPath: String, indicator: ProgressIndicator): CitationReport {
        val basePath = project.basePath ?: return CitationReport.failed("No project path")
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
            if (out.isCancelled) return CitationReport.failed("The citation check was cancelled.")
            if (out.isTimeout) return CitationReport.failed("The ARS script did not finish within 120 seconds.")
            if (out.exitCode != 0) {
                return CitationReport.failed("The ARS script exited with code ${out.exitCode}:\n${out.stderr.ifBlank { out.stdout }.take(500)}")
            }
            parseCitationOutputLegacy(out.stdout, out.stderr)
        } catch (e: Exception) {
            thisLogger().warn("ARS local scripts check failed", e)
            CitationReport.failed("ARS check failed: ${e.message}")
        }
    }

    // N10: parse the versioned JSON protocol. Tolerates a Markdown code fence or prose around the
    // object, which a model reply often adds despite the prompt.
    private fun tryParseJson(stdout: String): CitationReport? {
        val start = stdout.indexOf('{')
        val end = stdout.lastIndexOf('}')
        if (start < 0 || end <= start) return null
        val trimmed = stdout.substring(start, end + 1)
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
