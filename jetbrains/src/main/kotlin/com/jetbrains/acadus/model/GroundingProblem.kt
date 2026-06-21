package com.jetbrains.acadus.model

data class GroundingProblem(
    val binding: Binding,
    val expected: String,
    val actual: String
)

data class CitationReport(
    val checked: Int,
    val unresolved: List<String>,
    val raw: String
)
