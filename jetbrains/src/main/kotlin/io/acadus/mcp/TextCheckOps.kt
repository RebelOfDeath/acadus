package io.acadus.mcp

import com.intellij.openapi.components.service
import com.intellij.openapi.progress.ProgressIndicator
import com.intellij.openapi.project.Project
import io.acadus.engine.rules.TextCheckException
import io.acadus.engine.rules.TextCheckService
import io.acadus.engine.rules.TextFinding

/** What a call of `acadus_apply_rules` names, looked up before the person is asked. */
internal class ChosenFindings(val apply: List<TextFinding>, val dismiss: List<TextFinding>)

/** Check text for agents. TypeScript: `ops/TextCheckOps.ts`. */
internal class TextCheckOps(private val project: Project) {

    private val service get() = project.service<TextCheckService>()

    fun check(file: String, indicator: ProgressIndicator?): TextCheckInfo = translated {
        project.requireAcadusProject()
        val report = service.check(file.trim().ifEmpty { null }, indicator)
        TextCheckInfo(
            report.findings.map(::info), report.paragraphs, report.read, report.calls, report.unusable, report.failures
        )
    }

    /** The findings that the ids name, or a tool error for the first id that names none. */
    fun toApply(ids: List<String>, dismissIds: List<String>): ChosenFindings = translated {
        project.requireAcadusProject()
        if (ids.isEmpty() && dismissIds.isEmpty()) toolError("Pass at least one id.")
        val open = service.pending()
        fun named(list: List<String>) = list.distinct().map { id ->
            open.firstOrNull { it.id == id } ?: toolError("No open finding '$id'. acadus_check_text lists them.")
        }
        val apply = named(ids)
        val dismiss = named(dismissIds)
        apply.firstOrNull { it in dismiss }?.let { toolError("'${it.id}' is in both lists.") }
        apply.firstOrNull { it.rule.isEmpty() }
            ?.let { toolError("'${it.id}' has no rule to write. Fix its sentence, or pass it in dismissIds.") }
        ChosenFindings(apply, dismiss)
    }

    fun apply(chosen: ChosenFindings): AppliedRulesInfo = translated {
        val outcome = service.apply(chosen.apply)
        service.dismiss(chosen.dismiss)
        AppliedRulesInfo(
            outcome.applied.map(::info),
            outcome.skipped.map { (finding, reason) -> SkippedRule(finding.id, reason) },
            chosen.dismiss.size
        )
    }

    private fun info(finding: TextFinding) = with(finding) {
        TextFindingInfo(id, file, line, sentence, rule, claim, state, values)
    }

    private fun <T> translated(block: () -> T): T = try {
        block()
    } catch (e: TextCheckException) {
        toolError(e.message.orEmpty())
    }

    companion object {
        /** The question that a person answers before the rules are written. */
        fun applyQuestion(findings: List<TextFinding>): String = "An AI agent asks to write these rules above their sentences:\n" +
            findings.joinToString("\n") {
                val broken = if (it.state == "broken") " (does not hold now: ${it.values})" else ""
                "${it.file}:${it.line}: ${it.rule}$broken\n  ${it.sentence}"
            }
    }
}
