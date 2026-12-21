package io.acadus.model

data class PropagationResult(
    val producerId: String,
    val executed: ExecutionResult,
    val updatedArtifacts: List<ArtifactUpdate>,
    val proposedRewrites: List<ProposedRewrite>,
    // How many passages the AI rewrite backend was actually asked about, regardless of whether it
    // proposed a change -- lets the UI tell "backend ran but had nothing to change" apart from
    // "backend never ran" instead of both looking like silent no-ops.
    val rewriteAttempts: Int = 0,
    // Passages where the AI rewrite was asked and failed (the value was substituted instead).
    val rewriteFailures: Int = 0,
    // Set when the producer was deliberately not run (an upstream producer failed), so [executed]
    // is a placeholder and not a real run.
    val notRunReason: String? = null
) {
    val stderrFilePath: String? get() = executed.stderrFilePath
}

data class ArtifactUpdate(
    val artifactId: String,
    val oldHash: String?,
    val newHash: String,
    val changed: Boolean
)

data class ProposedRewrite(
    val binding: Binding,
    val originalSentence: String,
    val proposedSentence: String,
    val manuscriptPath: String = binding.manuscriptPath,
    val sentenceStartOffset: Int = -1,
    val sentenceEndOffset: Int = -1,
    // The value change that prompted the rewrite, shown in the review dialog; null when not known.
    val oldValue: String? = null,
    val newValue: String? = null
)
