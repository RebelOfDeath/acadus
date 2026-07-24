package com.jetbrains.acadus.adapters.ai

/** No-op backend: replaces the old value with the new value verbatim. Always available. */
class SubstitutionBackend : RewriteBackend {
    override fun isAvailable() = true
    override fun propose(
        maskedSentence: String, oldValue: String, newValue: String,
        context: String?, valueContext: String?
    ): RewriteOutcome =
        RewriteOutcome.Proposed(maskedSentence.replaceFirst(oldValue, newValue))
}
