package com.jetbrains.acadus.model

data class GroundingProblem(
    val binding: Binding,
    val expected: String,
    val actual: String
)

data class UnresolvedCitation(val key: String, val reason: String)

data class CitationReport(
    val checked: Int,
    val unresolved: List<String>,     // keys only, for backwards-compat display
    val unresolvedDetails: List<UnresolvedCitation> = emptyList(),
    val warnings: List<String> = emptyList(),
    val raw: String,
    // Set when the check itself didn't run to completion, so [checked] and [unresolved] mean nothing.
    val failure: String? = null
) {
    companion object {
        fun failed(reason: String) = CitationReport(0, emptyList(), raw = reason, failure = reason)
    }
}
