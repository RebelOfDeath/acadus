package com.jetbrains.acadus.model

data class GroundingProblem(
    val binding: Binding,
    val expected: String,
    val actual: String
)
