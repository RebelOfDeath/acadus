package com.jetbrains.acadus.adapters.exp

import com.intellij.openapi.project.Project
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import java.io.File

/**
 * The targets acadus-exp knows (`targets list`) and the checks of one (`targets check`). With no
 * configuration acadus-exp runs on an implicit `local` target that `targets list` does not show;
 * [list] adds it, so the picker always has something to offer.
 */
object TargetCatalog {

    private const val IMPLICIT_LOCAL = "local"

    fun implicitLocal(): ExpTarget = ExpTarget(IMPLICIT_LOCAL, valid = true, isDefault = true, host = "local", scheduler = "direct", env = "bare", problems = emptyList(), implicit = true)

    fun list(project: Project): ExpTargetList {
        val exe = AcadusExpCli.resolve(project) ?: return ExpTargetList(emptyList(), null, emptyList(), error = "acadus-exp is not installed")
        return parseList(AcadusExpCli.run(exe.path, project.basePath?.let { File(it) }, listOf("targets", "list")))
    }

    fun parseList(result: AcadusExpCli.Result): ExpTargetList {
        if (!result.ok) return ExpTargetList(emptyList(), null, emptyList(), error = result.failureMessage())
        val json = result.json!!
        val default = json.string("default")
        val targets = (json["targets"] as? JsonArray).orEmpty().mapNotNull { element ->
            val t = element as? JsonObject ?: return@mapNotNull null
            val name = t.string("name") ?: return@mapNotNull null
            val summary = t["summary"] as? JsonObject
            ExpTarget(
                name = name,
                valid = t.bool("valid") ?: true,
                isDefault = t.bool("default") ?: (name == default),
                host = summary?.string("host").orEmpty(),
                scheduler = summary?.string("scheduler").orEmpty(),
                env = summary?.string("env").orEmpty(),
                problems = problemTexts(t["problems"])
            )
        }
        val problems = problemTexts(json["problems"])
        return if (targets.isEmpty()) ExpTargetList(listOf(implicitLocal()), null, problems)
        else ExpTargetList(targets, default, problems)
    }

    private fun problemTexts(element: kotlinx.serialization.json.JsonElement?): List<String> =
        (element as? JsonArray).orEmpty().mapNotNull {
            (it as? JsonObject)?.string("message") ?: (it as? JsonPrimitive)?.contentOrNull
        }

    /** Runs `targets check NAME` (blank: the default). A failing check is a result, not an error; [ExpTargetCheck.error] is for a command that did not answer. */
    fun check(project: Project, name: String?): ExpTargetCheck {
        val exe = AcadusExpCli.resolve(project) ?: return ExpTargetCheck(name.orEmpty(), emptyList(), 0, 0, error = "acadus-exp is not installed")
        // The implicit local target has no name acadus-exp accepts (`targets check local` and `run --target local` fail
        // with unknown-target while no target is configured): its check is the check of the default.
        val implicit = name == IMPLICIT_LOCAL && list(project).targets.all { it.implicit }
        val args = buildList { add("targets"); add("check"); if (!name.isNullOrBlank() && !implicit) add(name) }
        return parseCheck(name.orEmpty(), AcadusExpCli.run(exe.path, project.basePath?.let { File(it) }, args, timeoutMs = 180_000))
    }

    fun parseCheck(name: String, result: AcadusExpCli.Result): ExpTargetCheck {
        val json = result.json
        val checks = (json?.get("checks") as? JsonArray).orEmpty().mapNotNull { element ->
            val c = element as? JsonObject ?: return@mapNotNull null
            ExpCheck(c.string("check") ?: return@mapNotNull null, c.string("status") ?: "ok", c.string("message").orEmpty())
        }
        // A failed check prints `status: failure` with the checks; only a line without them is a command failure.
        if (checks.isEmpty() && !result.ok) return ExpTargetCheck(json?.string("target") ?: name, emptyList(), 0, 0, error = result.failureMessage())
        return ExpTargetCheck(
            target = json?.string("target") ?: name,
            checks = checks,
            failed = json?.int("failed") ?: checks.count { it.status == "failed" },
            warnings = json?.int("warnings") ?: checks.count { it.status == "warning" }
        )
    }
}
