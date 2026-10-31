package com.jetbrains.acadus.model

data class ExecutionResult(
    val exitCode: Int,
    val stdout: String,
    val stderr: String,
    val durationMs: Long,
    val stdoutFilePath: String? = null,
    val stderrFilePath: String? = null,
    // The process was killed, so [exitCode] says nothing about the script itself.
    val timedOut: Boolean = false,
    val cancelled: Boolean = false,
    /** The run's id, when a run record was created. */
    val runId: String? = null,
    /** `built-in` or `acadus-exp`, when the run went through a runner. */
    val runner: String? = null,
    /** The run's lifecycle state (`finished`, `failed`, `cancelled`, `lost`), when a record says. */
    val state: String? = null,
    /**
     * A stable reason the run did not start or could not be followed: [ACADUS_EXP_MISSING], or the
     * `code` of an acadus-exp failure line (`unknown-target`, `lock-held`, ...).
     */
    val failureCode: String? = null
) {
    val succeeded: Boolean get() = exitCode == 0 && !timedOut && !cancelled

    companion object {
        /** acadus-exp is the selected runner and the plugin found no executable. Nothing was run. */
        const val ACADUS_EXP_MISSING = "acadus-exp-missing"
    }
}
