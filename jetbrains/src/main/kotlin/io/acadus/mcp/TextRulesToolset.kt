package io.acadus.mcp

import com.intellij.mcpserver.McpToolset
import com.intellij.mcpserver.annotations.McpDescription
import com.intellij.mcpserver.annotations.McpTool
import com.intellij.openapi.components.service
import com.intellij.openapi.project.Project
import io.acadus.engine.rules.LocatedRule
import io.acadus.engine.rules.RuleSentences
import io.acadus.engine.rules.RuleState
import io.acadus.engine.rules.RuleStoreException
import io.acadus.engine.rules.TextRuleService
import io.acadus.engine.rules.jsTrim
import kotlinx.serialization.Serializable

/** [rule] is the comment's rule text as written; [sentence] is the sentence without comments, with single spaces. */
@Serializable
data class RuleInfo(
    val file: String,
    val line: Int,
    val rule: String,
    val state: String,
    val message: String,
    val warnings: List<String>,
    val sentence: String?
)

@Serializable
data class RuleRef(
    @property:McpDescription("The .tex file, relative to the project.") val file: String,
    @property:McpDescription("The line of the rule comment, from 1.") val line: Int
)

@Serializable
data class RuleCheckReport(val rules: List<RuleInfo>, val problem: String? = null)

@Serializable
data class AcceptedRules(val accepted: List<RuleInfo>)

@Serializable
data class RuleCounts(val holds: Int, val broken: Int, val cannotCheck: Int, val needsReview: Int, val invalid: Int)

/** One finding of Check text. [rule] is empty for a claim that no rule can state. */
@Serializable
data class TextFindingInfo(
    val id: String,
    val file: String,
    val line: Int,
    val sentence: String,
    val rule: String,
    val claim: String,
    val state: String,
    val values: String
)

@Serializable
data class TextCheckInfo(
    val findings: List<TextFindingInfo>,
    /** Paragraphs that use a tracked value. */
    val paragraphs: Int,
    /** Paragraphs a model read in this call. */
    val read: Int,
    val calls: Int,
    /** Proposals that were dropped, because their rule cannot be read or tested. */
    val unusable: Int,
    val failures: List<String>
)

@Serializable
data class SkippedRule(val id: String, val reason: String)

@Serializable
data class AppliedRulesInfo(val applied: List<TextFindingInfo>, val skipped: List<SkippedRule>, val dismissed: Int)

internal fun ruleInfo(rule: LocatedRule) = RuleInfo(
    file = rule.file,
    line = rule.line,
    rule = jsTrim(rule.checked.comment.rule),
    state = rule.checked.state.wireName,
    message = rule.checked.message,
    warnings = rule.checked.warnings,
    sentence = rule.checked.comment.sentence?.let { RuleSentences.normalize(it.text) }
)

/** The rules that the manuscript states about its values. */
internal class TextRulesOps(private val project: Project) {

    private val service get() = project.service<TextRuleService>()

    fun check(): RuleCheckReport {
        project.requireAcadusProject()
        val report = service.check()
        return RuleCheckReport(report.rules.map(::ruleInfo), report.problem)
    }

    /** The rules [refs] name, or a tool error for the first that is not a rule a person can accept. */
    fun toAccept(refs: List<RuleRef>): List<RuleInfo> {
        project.requireAcadusProject()
        if (refs.isEmpty()) toolError("Pass at least one rule.")
        val rules = service.check().rules
        return refs.map { ref ->
            val rule = rules.firstOrNull { it.file == ref.file && it.line == ref.line }?.takeIf { it.entry != null }
                ?: toolError("No rule that can be accepted at ${ref.file}:${ref.line}. acadus_check_rules lists the rules.")
            ruleInfo(rule)
        }
    }

    /** The question that a person answers before the rules count as accepted. */
    fun acceptQuestion(rules: List<RuleInfo>): String = "An AI agent asks you to accept these rules:\n" +
        rules.joinToString("\n") { "${it.file}:${it.line}: ${it.rule}\n  ${it.sentence.orEmpty()}" }

    /** Accept the rules a person was shown. One whose rule or sentence changed meanwhile is left out. */
    fun accept(shown: List<RuleInfo>): AcceptedRules = try {
        val accepted = service.accept { rule ->
            val info = ruleInfo(rule)
            shown.any { it.file == info.file && it.line == info.line && it.rule == info.rule && it.sentence == info.sentence }
        }
        AcceptedRules(accepted.map(::ruleInfo))
    } catch (e: RuleStoreException) {
        toolError(e.message.orEmpty())
    }

    fun counts(): RuleCounts {
        val states = service.check().rules.groupingBy { it.checked.state }.eachCount()
        fun count(state: RuleState) = states[state] ?: 0
        return RuleCounts(
            holds = count(RuleState.HOLDS),
            broken = count(RuleState.BROKEN),
            cannotCheck = count(RuleState.CANNOT_CHECK),
            needsReview = count(RuleState.NEEDS_REVIEW),
            invalid = count(RuleState.INVALID)
        )
    }

    /** The rules that a run may have broken: all but those that hold and those that wait for a review. */
    fun problems(): List<RuleInfo> = service.check().rules
        .filter { it.checked.state != RuleState.HOLDS && it.checked.state != RuleState.NEEDS_REVIEW }
        .map(::ruleInfo)
}

class AcadusTextRulesToolset : McpToolset {

    @McpTool(name = "acadus_check_rules")
    @McpDescription(
        "Tests every rule the manuscript states about its values (LaTeX comments like " +
        "% acadus:holds acc_ours > acc_base above a sentence) against the current result files. No model call. " +
        "States: holds; broken (the text claims something the values contradict: fix the sentence or the rule); " +
        "cannot_check (a value is missing or not a number, so nothing is known); needs_review (the rule is new or " +
        "its sentence changed, and the person has not accepted it); invalid (the rule cannot be read)."
    )
    suspend fun checkRules(): RuleCheckReport = acadusCall { TextRulesOps(it).check() }

    @McpTool(name = "acadus_accept_rules")
    @McpDescription(
        "Records that the person agrees that rules say what their sentences claim, for the sentences as they are " +
        "now. Asks the person to confirm. Call it after you wrote rules or changed a sentence that has one."
    )
    suspend fun acceptRules(
        @McpDescription("The rules to accept, by file and line as acadus_check_rules returns them.") rules: List<RuleRef>
    ): AcceptedRules {
        val shown = acadusCall { TextRulesOps(it).toAccept(rules) }
        val question = acadusCall { TextRulesOps(it).acceptQuestion(shown) }
        confirmWithUser("Acadus: accept text rules", question)
        return acadusCall { TextRulesOps(it).accept(shown) }
    }

    @McpTool(name = "acadus_check_text")
    @McpDescription(
        "Has a model read the manuscript for claims about tracked values (\"A had the lowest error\", \"most papers\") " +
        "and propose a rule for each. It reads about 15 paragraphs in one call, and only paragraphs whose text or " +
        "values changed since they were last read. Returns every open finding: state holds or broken is what the " +
        "current values say about the proposed rule, so broken is a claim that is already false; unverified is a " +
        "claim the model calls false without a rule. Nothing is written to the manuscript. Show the person the " +
        "findings, then pass the ones they agree with to acadus_apply_rules."
    )
    suspend fun checkText(
        @McpDescription("One .tex file, relative to the project; blank reads the whole manuscript.") file: String = ""
    ): TextCheckInfo = acadusTask("Acadus: checking text") { project, indicator -> TextCheckOps(project).check(file, indicator) }

    @McpTool(name = "acadus_apply_rules")
    @McpDescription(
        "Writes proposed rules as comments above their sentences and records them as accepted, for findings of " +
        "acadus_check_text that the person agreed with. Asks the person to confirm."
    )
    suspend fun applyRules(
        @McpDescription("Ids of the findings whose rules to write.") ids: List<String>,
        @McpDescription("Ids of the findings the person turned down; they are not proposed again.") dismissIds: List<String> = emptyList()
    ): AppliedRulesInfo {
        val chosen = acadusCall { TextCheckOps(it).toApply(ids, dismissIds) }
        if (chosen.apply.isNotEmpty()) confirmWithUser("Acadus: add text rules", TextCheckOps.applyQuestion(chosen.apply))
        return acadusCall { TextCheckOps(it).apply(chosen) }
    }

    @McpTool(name = "acadus_suggest_wording")
    @McpDescription(
        "Has a model suggest new wording for sentences whose rule is broken, about 15 sentences in one call. Each " +
        "proposal has the corrected sentence and the rules that state its new claims, which Acadus tested: they hold " +
        "for the current values. Proposals wait as pending rewrites and nothing is written. Show the person each one, " +
        "then use acadus_apply_rewrite or acadus_discard_rewrite."
    )
    suspend fun suggestWording(
        @McpDescription("The broken rules, by file and line as acadus_check_rules returns them; empty means every broken rule.") rules: List<RuleRef> = emptyList()
    ): SuggestedWordingInfo = acadusTask("Acadus: suggesting wording") { project, indicator -> RegenerationOps(project).suggestWording(rules, indicator) }
}
