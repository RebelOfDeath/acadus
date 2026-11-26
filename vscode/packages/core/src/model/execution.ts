/** `failureCode` of a run that did not start because acadus-exp is selected and missing. Kotlin: `ExecutionResult.ACADUS_EXP_MISSING`. */
export const ACADUS_EXP_MISSING = 'acadus-exp-missing';

/**
 * How one producer run ended, whichever runner ran it. Kotlin: `ExecutionResult` in
 * `model/ExecutionResult.kt`. Properties with a Kotlin default are optional here.
 */
export interface ExecutionResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  stdoutFilePath?: string | null;
  stderrFilePath?: string | null;
  /** The process was killed, so `exitCode` says nothing about the script itself. Default false. */
  timedOut?: boolean;
  /** Default false. */
  cancelled?: boolean;
  /** The run's id, when a run record was created. */
  runId?: string | null;
  /** `built-in` or `acadus-exp`, when the run went through a runner. */
  runner?: string | null;
  /** The run's lifecycle state, when a record says. */
  state?: string | null;
  /** A stable reason the run did not start or could not be followed, such as {@link ACADUS_EXP_MISSING}. */
  failureCode?: string | null;
}

/** True when the run exited 0 and was neither timed out nor cancelled. Kotlin: `ExecutionResult.succeeded`. */
export function executionSucceeded(result: ExecutionResult): boolean {
  return result.exitCode === 0 && !result.timedOut && !result.cancelled;
}
