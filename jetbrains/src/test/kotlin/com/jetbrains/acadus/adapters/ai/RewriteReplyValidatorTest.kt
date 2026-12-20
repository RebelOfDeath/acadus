package com.jetbrains.acadus.adapters.ai

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class RewriteReplyValidatorTest {

    @Test
    fun `accepts a reply that omits the literal new value when the old value was macro-masked`() {
        // \acadusvalue{acc} was masked to «P1» before the model ever saw it, so a correct
        // rewrite legitimately never spells out the number in prose.
        val outcome = RewriteReplyValidator.validate(
            rawReply = "The model achieves a test accuracy of «P1», suggesting weaker generalization.",
            maskedSentence = "The model achieves a test accuracy of «P1», confirming strong generalization.",
            oldValue = "0.93",
            newValue = "0.27"
        )
        assertTrue(outcome is RewriteOutcome.Proposed)
    }

    @Test
    fun `degrades a reply that omits the new value when the old value was a literal inline number`() {
        val outcome = RewriteReplyValidator.validate(
            rawReply = "The model achieves strong accuracy.",
            maskedSentence = "The model achieves an accuracy of 0.93.",
            oldValue = "0.93",
            newValue = "0.27"
        )
        assertTrue(outcome is RewriteOutcome.Degraded)
    }

    @Test
    fun `accepts a reply that restates a literal inline number`() {
        val outcome = RewriteReplyValidator.validate(
            rawReply = "The model achieves an accuracy of 0.27.",
            maskedSentence = "The model achieves an accuracy of 0.93.",
            oldValue = "0.93",
            newValue = "0.27"
        )
        assertTrue(outcome is RewriteOutcome.Proposed)
    }

    @Test
    fun `degrades a reply that drops a LaTeX-style placeholder`() {
        val outcome = RewriteReplyValidator.validate(
            rawReply = "The model achieves weaker generalization.",
            maskedSentence = "The model achieves an accuracy of «P1», confirming strong generalization.",
            oldValue = "0.93",
            newValue = "0.27"
        )
        assertTrue(outcome is RewriteOutcome.Degraded)
        assertEquals(
            "model dropped sentinels: «P1»",
            (outcome as RewriteOutcome.Degraded).reason
        )
    }

    @Test
    fun `degrades a reply that drops an anchor-style placeholder`() {
        val outcome = RewriteReplyValidator.validate(
            rawReply = "The model achieves weaker generalization.",
            maskedSentence = "The model achieves an accuracy of ⟦A0⟧, confirming strong generalization.",
            oldValue = "0.93",
            newValue = "0.27"
        )
        assertTrue(outcome is RewriteOutcome.Degraded)
    }

    @Test
    fun `degrades an empty reply`() {
        val outcome = RewriteReplyValidator.validate(
            rawReply = "   ",
            maskedSentence = "The model achieves an accuracy of «P1».",
            oldValue = "0.93",
            newValue = "0.27"
        )
        assertTrue(outcome is RewriteOutcome.Degraded)
    }

    @Test
    fun `degrade fallback substitutes the literal old value when present`() {
        val outcome = RewriteReplyValidator.degrade(
            maskedSentence = "The model achieves an accuracy of 0.93.",
            oldValue = "0.93",
            newValue = "0.27",
            reason = "test"
        )
        assertEquals("The model achieves an accuracy of 0.27.", (outcome as RewriteOutcome.Degraded).sentence)
    }

    @Test
    fun `degrade fallback is a no-op when the old value is masked away`() {
        val sentence = "The model achieves an accuracy of «P1»."
        val outcome = RewriteReplyValidator.degrade(
            maskedSentence = sentence,
            oldValue = "0.93",
            newValue = "0.27",
            reason = "test"
        )
        assertEquals(sentence, (outcome as RewriteOutcome.Degraded).sentence)
    }
}
