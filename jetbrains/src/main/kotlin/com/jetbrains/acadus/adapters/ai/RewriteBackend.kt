package com.jetbrains.acadus.adapters.ai

sealed class RewriteOutcome {
    /** The model produced an acceptable rewrite. */
    data class Proposed(val sentence: String) : RewriteOutcome()
    /** Validation failed or no backend was available; `sentence` is the substitution fallback. */
    data class Degraded(val sentence: String, val reason: String) : RewriteOutcome()
}

interface RewriteBackend {
    fun isAvailable(): Boolean
    /**
     * [maskedSentence] has anchor and LaTeX sentinels replaced with opaque tokens.
     * The returned sentence must preserve every token present in the input.
     */
    fun propose(maskedSentence: String, oldValue: String, newValue: String): RewriteOutcome
}
