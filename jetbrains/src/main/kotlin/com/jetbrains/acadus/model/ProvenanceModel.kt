package com.jetbrains.acadus.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
enum class ArtifactKind {
    @SerialName("figure") FIGURE,
    @SerialName("value") VALUE
}

@Serializable
data class Producer(
    val id: String,
    val script: String,
    val interpreter: String = "project",
    val inputs: List<String> = emptyList(),
    val artifacts: List<ArtifactDecl>,
    val args: List<String> = emptyList(),
    val env: Map<String, String> = emptyMap(),
    val cwd: String? = null,
    /** The idea versions this producer's runs test, as declared in the manifest (`tests`). */
    val tests: List<ProducerTest> = emptyList()
)

/**
 * One entry of a producer's `tests` declaration: the idea version in an acadus-kb knowledge base
 * that the producer's runs speak to. [kb] is the knowledge base's id (`acadus-kb id`) and may be
 * left out. The plugin copies the list into a run export; it never reads the idea.
 */
@Serializable
data class ProducerTest(
    val kb: String? = null,
    val idea: String,
    val version: Int
)

@Serializable
data class ArtifactDecl(
    val id: String,
    val kind: ArtifactKind,
    val path: String,
    val selector: String? = null,
    val format: String? = null
)

@Serializable
data class Binding(
    val artifactId: String,
    val manuscriptPath: String,
    val startOffset: Int,
    val endOffset: Int,
    val kind: ArtifactKind,
    val renderedText: String? = null
)

@Serializable
data class Fingerprint(
    val producerId: String,
    val inputsHash: String,
    val outputsHash: Map<String, String>,
    val producedAtCommit: String?,
    val producedAtIso: String?,
    val producedDirty: Boolean = false,  // P6: true if working tree was dirty at production time
    /**
     * Which fingerprint rules produced [inputsHash] (`docs/run-format.md`): 1 for a fingerprint
     * written before the field existed (absent in `graph.json`), 2 for the current rules.
     */
    val fingerprintVersion: Int = 1
)

@Serializable
data class ProvenanceGraph(
    val producers: List<Producer>,
    val bindings: List<Binding>,
    val fingerprints: Map<String, Fingerprint>
)

enum class StaleReason { NONE, INPUT_CHANGED, OUTPUT_MISSING, NEVER_PRODUCED, VALUE_MISMATCH, OUTPUT_DRIFTED, FINGERPRINT_VERSION }

data class StaleStatus(val artifactId: String, val reason: StaleReason)
