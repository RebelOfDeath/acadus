package io.acadus.mcp

import io.acadus.engine.rules.TextCheckTestCase

class TextCheckOpsTest : TextCheckTestCase() {

    private val ops get() = TextCheckOps(project)

    private fun found() = background { ops.check("", null) }

    fun testProposesRulesAndAppliesTheChosenOnes() {
        manuscript(listOf(finding("1.2", "ours > base"), finding("2.1", "", "false claim")))

        val findings = found().findings

        assertEquals(listOf("holds", "unverified"), findings.map { it.state })
        val (rule, bare) = findings
        fun refused(ids: List<String>, dismiss: List<String> = emptyList()) =
            expectFailure<AcadusToolException> { background { ops.toApply(ids, dismiss) } }.message
        assertEquals("Pass at least one id.", refused(emptyList()))
        assertEquals("No open finding 't0'. acadus_check_text lists them.", refused(listOf("t0")))
        assertEquals("'${bare.id}' has no rule to write. Fix its sentence, or pass it in dismissIds.", refused(listOf(bare.id)))
        assertEquals("'${rule.id}' is in both lists.", refused(listOf(rule.id), listOf(rule.id)))

        val chosen = background { ops.toApply(listOf(rule.id), listOf(bare.id)) }

        assertEquals(
            "An AI agent asks to write these rules above their sentences:\npaper/main.tex:1: ours > base\n" +
                "  It beats the baseline (\\acadusvalue{base}).",
            TextCheckOps.applyQuestion(chosen.apply)
        )
        val outcome = background { ops.apply(chosen) }
        assertEquals(listOf(rule.id), outcome.applied.map { it.id })
        assertEmpty(outcome.skipped)
        assertEquals(1, outcome.dismissed)
        assertEmpty(found().findings)
    }

    fun testTheQuestionSaysWhenARuleDoesNotHold() {
        manuscript(listOf(finding("2.1", "base > ours")))
        val id = found().findings.single().id

        val question = TextCheckOps.applyQuestion(background { ops.toApply(listOf(id), emptyList()) }.apply)

        assertTrue(question, "base > ours (does not hold now: base is 1, ours is 2)" in question)
    }
}
