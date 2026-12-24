package io.acadus.agents

import com.intellij.openapi.components.Service
import com.intellij.openapi.components.service
import com.intellij.openapi.diagnostic.thisLogger
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import io.acadus.AcadusBundle
import io.acadus.settings.AcadusConfig
import java.io.File
import java.time.Instant

/**
 * The one way the plugin calls a model or an agent. A caller describes an [AgentJob]; this service
 * picks the engine and model from settings, refuses a job the engine cannot satisfy, runs it with
 * one timeout and cancellation behaviour, checks a structured reply against its schema, and writes
 * a record of the job. Nothing here throws to the caller: every problem is an [AgentResult].
 *
 * [run] blocks, so call it from a background thread (a task's indicator is passed as [run]'s
 * `indicator` so cancelling the task cancels the job).
 */
@Service(Service.Level.PROJECT)
class AgentService(private val project: Project) {

    /** Where job records go. Null skips writing them. Tests point it at a scratch directory. */
    @Volatile
    internal var recordsDir: () -> File? = { project.basePath?.let { File(it, ".acadus/agent-jobs") } }

    /** The secrets to scrub from a record's error text. Defaults to the AI API key. */
    @Volatile
    internal var secrets: () -> List<String> = {
        listOfNotNull(runCatching { project.service<AcadusConfig>().resolveApiKey() }.getOrNull())
    }

    fun resolve(role: String): ResolvedRole = AgentRoleResolver.resolve(project, role)

    fun run(job: AgentJob, indicator: ProgressIndicator? = null): AgentResult {
        val startedAt = Instant.now()
        val resolved = runCatching { resolve(job.role) }.getOrElse { ResolvedRole(job.role, AgentRoleResolver.FALLBACK_ENGINE, null) }
        val model = job.model?.trim()?.ifBlank { null } ?: resolved.model

        val result = try {
            execute(job, resolved, model, indicator)
        } catch (e: Exception) {
            thisLogger().warn("Agent job ${job.id} (${job.role}) failed unexpectedly", e)
            AgentResult(
                AgentStatus.FAILED,
                error = AcadusBundle.message("agent.error.threw", resolved.engineId, e.message ?: e.javaClass.simpleName)
            )
        }

        writeRecord(job, resolved, model, result, startedAt, Instant.now())
        return result
    }

    private fun execute(job: AgentJob, resolved: ResolvedRole, model: String?, indicator: ProgressIndicator?): AgentResult {
        val engine = AgentEngines.find(resolved.engineId)
            ?: return AgentResult(
                AgentStatus.FAILED,
                error = AcadusBundle.message("agent.error.engineNotInstalled", resolved.engineId, job.role, AgentEngines.ids().joinToString(", "))
            )

        val missing = missingCapabilities(job, engine)
        if (missing.isNotEmpty()) {
            return AgentResult(
                AgentStatus.FAILED,
                error = AcadusBundle.message(
                    "agent.error.missingCapabilities", engine.id, job.role, missing.joinToString(", ") { it.name.lowercase().replace('_', ' ') }
                )
            )
        }

        val schema = (job.output as? AgentOutput.JsonSchema)?.let {
            it.parsed() ?: return AgentResult(AgentStatus.FAILED, error = AcadusBundle.message("agent.error.invalidSchema", job.role))
        }

        val handle = engine.submit(job, model, project)
        val raw = handle.await(indicator, job.limits.timeoutMs)

        val withEngineContext = when {
            raw.engineUnavailable ->
                raw.copy(error = AcadusBundle.message("agent.error.engineUnavailable", engine.id, raw.error ?: "", job.role))
            raw.status == AgentStatus.FAILED && raw.error.isNullOrBlank() ->
                raw.copy(error = AcadusBundle.message("agent.error.failed", engine.id))
            else -> raw
        }
        if (schema == null || withEngineContext.status != AgentStatus.SUCCEEDED) return withEngineContext
        return checkOutput(withEngineContext, schema)
    }

    private fun checkOutput(result: AgentResult, schema: kotlinx.serialization.json.JsonElement): AgentResult {
        val value = JsonSchemaSubset.extractJson(result.text)
            ?: return result.copy(status = AgentStatus.INVALID_OUTPUT, error = AcadusBundle.message("agent.error.noJson"))
        val violations = JsonSchemaSubset.validate(schema, value)
        if (violations.isNotEmpty()) {
            return result.copy(
                status = AgentStatus.INVALID_OUTPUT,
                error = AcadusBundle.message("agent.error.schemaViolation", violations.joinToString("; "))
            )
        }
        return result.copy(parsed = value)
    }

    private fun missingCapabilities(job: AgentJob, engine: AgentEngine): List<AgentCapability> {
        val required = linkedSetOf<AgentCapability>()
        required += when (job.kind) {
            AgentKind.COMPLETION -> AgentCapability.COMPLETION
            AgentKind.AGENTIC -> AgentCapability.AGENTIC
        }
        if (job.mcp.isNotEmpty()) required += AgentCapability.MCP
        required += job.needs
        return required.filter { it !in engine.capabilities }
    }

    private fun writeRecord(
        job: AgentJob, resolved: ResolvedRole, model: String?, result: AgentResult, startedAt: Instant, finishedAt: Instant
    ) {
        try {
            val dir = recordsDir() ?: return
            // Only an error text can carry a secret. A job that succeeded never reads the password store, which
            // on a desktop without a keyring logged an IDE error blamed on Acadus at every regeneration.
            val secrets = if (result.error.isNullOrBlank()) emptyList() else secrets()
            val record = AgentJobRecord(
                id = job.id,
                role = job.role,
                kind = job.kind.name.lowercase(),
                engine = resolved.engineId,
                model = model,
                promptTemplateId = job.promptTemplate?.id,
                promptTemplateVersion = job.promptTemplate?.version,
                permissionProfile = job.permissions.profile.name.lowercase().replace('_', '-'),
                workspace = job.workspace?.path,
                mcpServers = job.mcp.map { it.name },
                status = result.status.name.lowercase(),
                startedAt = startedAt.toString(),
                finishedAt = finishedAt.toString(),
                durationMs = finishedAt.toEpochMilli() - startedAt.toEpochMilli(),
                inputTokens = result.usage?.inputTokens,
                outputTokens = result.usage?.outputTokens,
                cacheReadTokens = result.usage?.cacheReadTokens,
                cacheCreationTokens = result.usage?.cacheCreationTokens,
                costUsd = result.usage?.costUsd,
                turns = result.usage?.turns,
                changedFiles = result.changedFiles,
                transcript = result.transcript,
                error = AgentJobRecord.redact(result.error, secrets)
            )
            AgentJobRecord.write(dir, record)
        } catch (e: Exception) {
            thisLogger().warn("Could not write the record of agent job ${job.id}", e)
        }
    }
}
