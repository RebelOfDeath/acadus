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
    /**
     * R3: [context] is the surrounding paragraph text when acadus.ai.context = "paragraph".
     * Implementations may ignore it; the default is null (sentence-only).
     *
     * [valueContext], when present, describes every other \acadusvalue{} referenced within
     * [maskedSentence] besides the one this call is about — old->new for ids that also changed
     * in this run, or just the current value for ids that didn't — so the model can correctly
     * judge relational claims ("X closely matches Y") instead of leaving them unchanged for lack
     * of information. Unlike [context] this is not gated by a style preference: it's needed for
     * correctness, not verbosity.
     */
    fun propose(
        maskedSentence: String, oldValue: String, newValue: String,
        context: String? = null, valueContext: String? = null
    ): RewriteOutcome
}
