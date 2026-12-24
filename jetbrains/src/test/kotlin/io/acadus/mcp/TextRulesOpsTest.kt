package io.acadus.mcp

import com.intellij.openapi.progress.EmptyProgressIndicator
import io.acadus.engine.rules.TextRuleTestCase

class TextRulesOpsTest : TextRuleTestCase() {

    private val ops get() = TextRulesOps(project)

    private fun manuscript() {
        declareValues()
        paper(
            "% acadus:holds a < c", "A is below C.",
            "% acadus:holds a > c", "A is above C.",
            "% acadus:holds nope > 1", "Unknown.",
            "% acadus:holds a =", "Bad."
        )
    }

    private fun assertToolError(message: String, block: () -> Unit) =
        assertEquals(message, expectFailure<AcadusToolException>(block).message)

    fun testCheckReportsEveryRule() {
        manuscript()

        val report = ops.check()

        assertNull(report.problem)
        assertEquals(listOf("needs_review", "broken", "cannot_check", "invalid"), report.rules.map { it.state })
        assertEquals(
            RuleInfo("paper/main.tex", 1, "a < c", "needs_review", "This rule is new. Accept it if it says what the sentence claims.", emptyList(), "A is below C."),
            report.rules.first()
        )
    }

    fun testAcceptAsksAboutTheNamedRulesAndAcceptsThem() {
        manuscript()
        val none = "No rule that can be accepted at paper/main.tex:7. acadus_check_rules lists the rules."
        assertToolError("Pass at least one rule.") { ops.toAccept(emptyList()) }
        assertToolError(none) { ops.toAccept(listOf(RuleRef("paper/main.tex", 7))) }

        val shown = ops.toAccept(listOf(RuleRef("paper/main.tex", 1), RuleRef("paper/main.tex", 3)))

        assertEquals(
            "An AI agent asks you to accept these rules:\npaper/main.tex:1: a < c\n  A is below C.\npaper/main.tex:3: a > c\n  A is above C.",
            ops.acceptQuestion(shown)
        )
        assertEquals(listOf(1, 3), ops.accept(shown).accepted.map { it.line })
        assertEquals("holds", ops.check().rules.first().state)
    }

    fun testStatusCountsTheRulesAndSaysWhatToDo() {
        manuscript()

        val status = ProvenanceOps(project).status(reindex = false)

        assertEquals(RuleCounts(holds = 0, broken = 1, cannotCheck = 1, needsReview = 1, invalid = 1), status.textRules)
        val steps = status.nextSteps.filter { "claim(s)" in it || "text rule(s)" in it }
        assertEquals(
            listOf(
                "1 claim(s) in the text contradict the values: acadus_check_rules lists them.",
                "1 text rule(s) wait for the person's review: acadus_check_rules lists them, acadus_accept_rules asks the person.",
                "2 text rule(s) cannot be tested: acadus_check_rules says why."
            ),
            steps
        )
    }

    fun testARegenerationReportNamesTheRuleProblems() {
        manuscript()

        val report = RegenerationOps(project).propagateFromOutputs("train", EmptyProgressIndicator())

        assertEquals(listOf(3, 5, 7), report.ruleProblems.map { it.line })
    }
}
