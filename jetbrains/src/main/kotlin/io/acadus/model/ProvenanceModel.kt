package io.acadus.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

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
    val tests: List<ProducerTest> = emptyList(),
    /**
     * Manifest version 2: the `run:` block as the manifest has it (`{kind: python, script: ...}` or
     * `{kind: command, argv: [...]}`), kept as written. For `kind: python` the block's `script`,
     * `interpreter`, and `args` are also in [script], [interpreter], and [args]; for another kind
     * [script] is empty and only acadus-exp can run the producer.
     */
    val run: JsonObject? = null,
    /** Manifest version 2: declared parameters, as written (`name: {default, type, choices}` or a bare default). */
    val params: JsonObject? = null,
    /** Manifest version 2: `args`, `env`, or `both`; null when the manifest does not say. */
    val paramsStyle: String? = null,
    /** Manifest version 2: the producer's default target, a name from the compute configuration. */
    val target: String? = null
) {
    /** `python` unless a `run:` block names another kind. */
    val runKind: String get() = (run?.get("kind") as? JsonPrimitive)?.contentOrNull ?: "python"

    /** True when the built-in runner can run this producer: a Python script. */
    val runsOnBuiltIn: Boolean get() = runKind == "python" && script.isNotEmpty()

    /**
     * Why the built-in runner does not run this producer, with what to do. A script in R, Julia, MATLAB,
     * Octave or Stata gets a message that names the language; any other kind is called a command.
     */
    fun builtInRefusal(): String {
        val choose = "Select acadus-exp as the runner in Settings > Tools > Acadus."
        val language = io.acadus.engine.ScriptLanguage.forRunKind(runKind)?.takeIf { it.needsRunBlock }
        return if (language != null) {
            "The built-in runner runs Python scripts only, and '$id' runs a ${language.displayName} script (kind $runKind). $choose"
        } else {
            "The built-in runner runs Python scripts only, and '$id' runs a $runKind command. $choose"
        }
    }

    /** What to show for what the producer runs: its script, or a short form of its command. */
    val runSummary: String get() = when {
        script.isNotEmpty() -> script
        runKind == "command" -> {
            val argv = (run?.get("argv") as? kotlinx.serialization.json.JsonArray)?.joinToString(" ") { (it as? JsonPrimitive)?.contentOrNull ?: "" }
            val shell = (run?.get("shell") as? JsonPrimitive)?.contentOrNull
            (argv ?: shell ?: "command").take(60)
        }
        else -> runKind
    }
}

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
     * Which fingerprint rules produced [inputsHash] (`docs/agents/exp/run-format.md`): 1 for a fingerprint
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
