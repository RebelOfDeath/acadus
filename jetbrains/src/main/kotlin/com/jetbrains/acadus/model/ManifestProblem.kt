package com.jetbrains.acadus.model

data class ManifestProblem(
    val message: String,
    val path: String? = null
)

data class ManifestParseResult(
    val producers: List<Producer>,
    val problems: List<ManifestProblem>
)
