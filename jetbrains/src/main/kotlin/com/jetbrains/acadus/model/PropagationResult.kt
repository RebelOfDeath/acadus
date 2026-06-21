package com.jetbrains.acadus.model

data class PropagationResult(
    val producerId: String,
    val executed: ExecutionResult,
    val updatedArtifacts: List<ArtifactUpdate>,
    val proposedRewrites: List<ProposedRewrite>
)

data class ArtifactUpdate(
    val artifactId: String,
    val oldHash: String?,
    val newHash: String,
    val changed: Boolean
)

data class ProposedRewrite(
    val binding: Binding,
    val originalSentence: String,
    val proposedSentence: String
)
