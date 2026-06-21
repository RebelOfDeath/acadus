package com.jetbrains.acadus.model

data class BindingProblem(
    val message: String,
    val file: String,
    val offset: Int = 0
)

data class BindingParseResult(
    val bindings: List<Binding>,
    val problems: List<BindingProblem>
)
