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
    val raw: String
)
