package com.jetbrains.acadus.adapters

import com.intellij.openapi.progress.ProgressIndicator
import com.jetbrains.acadus.model.ExecutionResult
import com.jetbrains.acadus.model.Producer

/**
 * One run of a producer. [target] is a name from acadus-exp's compute configuration (null lets
 * acadus-exp choose: the producer's `target:`, then the configured default); [params] are
 * `--param name=value` overrides of the producer's declared parameters; [seed] is recorded and
 * hashed by acadus-exp. The built-in runner takes neither a target nor parameters.
 */
data class RunRequest(
    val producer: Producer,
    val target: String? = null,
    val params: Map<String, String> = emptyMap(),
    val seed: Long? = null
)

/**
 * Runs a producer and reports how it ended in the [ExecutionResult] the rest of the plugin reads
 * (propagation, fingerprints, and staleness work on the outputs and never on which runner wrote
 * them). Two implementations: [BuiltInRunner] (local Python, no scheduler) and
 * [com.jetbrains.acadus.adapters.exp.AcadusExpRunner]. [ExecutionService] picks one from the
 * runner setting and never falls back from one to the other on its own.
 */
interface ProducerRunner {
    /** `built-in` or `acadus-exp`, as in a run record's `runner`. */
    val id: String

    fun run(request: RunRequest, indicator: ProgressIndicator): ExecutionResult
}

/** The plugin's own local runner, which is [ExecutionService.runBuiltIn]. */
class BuiltInRunner(private val service: ExecutionService) : ProducerRunner {
    override val id: String get() = com.jetbrains.acadus.settings.RunnerKind.BUILT_IN

    override fun run(request: RunRequest, indicator: ProgressIndicator): ExecutionResult = service.runBuiltIn(request, indicator)
}
