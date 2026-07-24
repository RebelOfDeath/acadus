package com.jetbrains.acadus.adapters.ai

// Matches a leading/trailing code fence: optional language tag, optional newline
private val FENCE_LEADING = Regex("""^```[a-zA-Z]*\n?""")
private val FENCE_TRAILING = Regex("""```\s*$""")
// Anchor placeholders (AnchorProtector) look like ⟦A0⟧; LaTeX placeholders (LaTeXRewriteProtector)
// look like «P1» — both must survive a rewrite unmangled.
private val SENTINEL_PATTERN = Regex("""⟦[A-Z]\d+⟧|«P\d+»""")

/**
 * Shared reply validation for every [RewriteBackend]: strips quoting/code-fences the model
 * may add, then enforces that the reply keeps the new value and every anchor/LaTeX sentinel
 * present in the masked input — the contract [AiRewriteService] relies on to safely unmask.
 */
object RewriteReplyValidator {

    fun validate(rawReply: String?, maskedSentence: String, oldValue: String, newValue: String): RewriteOutcome {
        val reply = rawReply?.trim()
            ?.removePrefix("\"")?.removeSuffix("\"")
            ?.let { FENCE_LEADING.replace(it, "") }
            ?.let { FENCE_TRAILING.replace(it, "") }
            ?.trim()

        if (reply.isNullOrBlank()) {
            return RewriteOutcome.Degraded(maskedSentence, "model returned empty reply")
        }

        // Only require the reply to literally restate the new value when the old value was
        // itself literal text in the input. A \acadusvalue{} macro is masked to an opaque
        // placeholder before the model ever sees it, so a correct rewrite legitimately never
        // spells out the number in prose — the (preserved) macro is what renders it after
        // unmasking. Requiring it unconditionally would degrade every macro-bound rewrite.
        if (maskedSentence.contains(oldValue) && !reply.contains(newValue)) {
            return RewriteOutcome.Degraded(maskedSentence, "model omitted the new value")
        }

        val inputSentinels = SENTINEL_PATTERN.findAll(maskedSentence).map { it.value }.toSet()
        val outputSentinels = SENTINEL_PATTERN.findAll(reply).map { it.value }.toSet()
        val missing = inputSentinels - outputSentinels
        if (missing.isNotEmpty()) {
            return RewriteOutcome.Degraded(maskedSentence, "model dropped sentinels: ${missing.joinToString()}")
        }

        return RewriteOutcome.Proposed(reply)
    }

    /** Substitution fallback: replaces only the first occurrence; when absent returns the sentence unchanged. */
    fun degrade(maskedSentence: String, oldValue: String, newValue: String, reason: String): RewriteOutcome {
        val replaced = if (maskedSentence.contains(oldValue)) {
            maskedSentence.replaceFirst(oldValue, newValue)
        } else {
            maskedSentence
        }
        return RewriteOutcome.Degraded(replaced, reason)
    }
}
