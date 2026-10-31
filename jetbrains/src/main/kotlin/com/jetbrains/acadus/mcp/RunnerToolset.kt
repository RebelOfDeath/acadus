package com.jetbrains.acadus.mcp

import com.intellij.mcpserver.McpToolset
import com.intellij.mcpserver.annotations.McpDescription
import com.intellij.mcpserver.annotations.McpTool
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import com.jetbrains.acadus.adapters.ExecutionService
import com.jetbrains.acadus.adapters.exp.AcadusExpCli
import com.jetbrains.acadus.adapters.exp.TargetCatalog
import com.jetbrains.acadus.settings.RunnerKind
import kotlinx.serialization.Serializable

@Serializable
data class TargetInfo(
    val name: String,
    val valid: Boolean,
    val default: Boolean,
    val host: String,
    val scheduler: String,
    val environment: String,
    val problems: List<String>
)

@Serializable
data class TargetsReport(
    /** `acadus-exp` or `built-in`: the project's runner. */
    val runner: String,
    val targets: List<TargetInfo>,
    val defaultTarget: String?,
    val problems: List<String>,
    /** Why the list is empty: the built-in runner has no targets, or acadus-exp is missing or did not answer. */
    val note: String?
)

@Serializable
data class TargetCheckInfo(val check: String, val status: String, val message: String)

@Serializable
data class TargetCheckReport(
    val target: String,
    val ok: Boolean,
    val failed: Int,
    val warnings: Int,
    val checks: List<TargetCheckInfo>
)

/** Targets and their checks: plain blocking code over a Project, so tests can drive it directly. */
internal class RunnerOps(private val project: Project) {

    private val runner get() = project.service<ExecutionService>().runnerKind()

    fun targets(): TargetsReport {
        project.requireAcadusProject()
        if (runner != RunnerKind.ACADUS_EXP) {
            return TargetsReport(runner, emptyList(), null, emptyList(), "The built-in runner runs on this machine only and has no targets. Select acadus-exp in Settings > Tools > Acadus for targets.")
        }
        val list = TargetCatalog.list(project)
        if (list.error != null) return TargetsReport(runner, emptyList(), null, emptyList(), list.error)
        return TargetsReport(
            runner = runner,
            targets = list.targets.map { TargetInfo(it.name, it.valid, it.isDefault, it.host, it.scheduler, it.env, it.problems) },
            defaultTarget = list.default,
            problems = list.problems,
            note = if (list.targets.all { it.implicit }) "No targets are configured; acadus-exp uses an implicit local target." else null
        )
    }

    fun checkTarget(name: String?): TargetCheckReport {
        project.requireAcadusProject()
        if (runner != RunnerKind.ACADUS_EXP) toolError("Targets need the acadus-exp runner, and this project uses the built-in runner (Settings > Tools > Acadus).")
        if (AcadusExpCli.resolve(project) == null) toolError("acadus-exp was not found. Install it with: ${AcadusExpCli.INSTALL_COMMAND}")
        val result = TargetCatalog.check(project, name?.takeIf { it.isNotBlank() })
        if (result.error != null) toolError("The target check did not run: ${result.error}")
        return TargetCheckReport(
            target = result.target,
            ok = result.ok,
            failed = result.failed,
            warnings = result.warnings,
            checks = result.checks.map { TargetCheckInfo(it.check, it.status, it.message) }
        )
    }
}

class AcadusRunnerToolset : McpToolset {

    @McpTool(name = "acadus_targets")
    @McpDescription(
        "Lists the acadus-exp targets of this project (host, scheduler, and environment kinds, whether " +
        "each is valid, and which is the default), for the target argument of acadus_regenerate. " +
        "Says so when the project uses the built-in runner, which has no targets, or acadus-exp is missing."
    )
    suspend fun targets(): TargetsReport = acadusCall { RunnerOps(it).targets() }

    @McpTool(name = "acadus_check_target")
    @McpDescription(
        "Runs acadus-exp's checks of one target against this machine and, for an ssh target, the host " +
        "(connection, work directory, tools, environment) and returns each check as ok, warning, or " +
        "failed with its message. Leave the name empty for the default target. Reaches the host, so the IDE asks the user first unless MCP brave mode is on."
    )
    suspend fun checkTarget(
        @McpDescription("Target name from acadus_targets; empty for the default target.") target: String? = null
    ): TargetCheckReport {
        confirmWithUser("Acadus: check target", "An AI agent wants to run acadus-exp's checks for target '${target ?: "default"}', which may connect to its host.")
        return acadusCall { RunnerOps(it).checkTarget(target) }
    }
}
