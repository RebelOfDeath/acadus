import type { JsonObject } from './json';
import type { ArtifactDecl, ProducerTest } from './provenance';

/** The lifecycle states of a run (`docs/agents/exp/run-format.md`, "Lifecycle"). Kotlin: `RunState`. */
export const RunState = {
  QUEUED: 'queued',
  RUNNING: 'running',
  FINISHED: 'finished',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
  LOST: 'lost',
  ALL: ['queued', 'running', 'finished', 'failed', 'cancelled', 'lost'],
  TERMINAL: ['finished', 'failed', 'cancelled'],
} as const;

/** One of the six run states. */
export type RunStateName = 'queued' | 'running' | 'finished' | 'failed' | 'cancelled' | 'lost';

const TRANSITIONS: Readonly<Record<RunStateName, readonly RunStateName[]>> = {
  queued: ['running', 'failed', 'cancelled', 'lost'],
  running: ['finished', 'failed', 'cancelled', 'lost'],
  lost: ['finished', 'failed', 'cancelled'],
  finished: [],
  failed: [],
  cancelled: [],
};

/** Whether `to` is one of the six states. */
export function isRunState(value: unknown): value is RunStateName {
  return typeof value === 'string' && (RunState.ALL as readonly string[]).includes(value);
}

/** Whether a run in `from` may move to `to`. A move to the state a run is in is refused. */
export function canMove(from: string, to: string): boolean {
  return isRunState(from) && (TRANSITIONS[from] as readonly string[]).includes(to);
}

/** Whether `state` is `finished`, `failed` or `cancelled`. */
export function isTerminalState(state: string): boolean {
  return (RunState.TERMINAL as readonly string[]).includes(state);
}

/** The state of a run that has ended, as a version 1 record implies it. Kotlin: `RunState.derive`. */
export function deriveRunState(
  exitCode: number,
  timedOut: boolean,
  cancelled: boolean,
): RunStateName {
  if (cancelled) return 'cancelled';
  if (timedOut || exitCode !== 0) return 'failed';
  return 'finished';
}

/** `runner` value of the plugin's own runner. Kotlin: `RunRecords.BUILT_IN`. */
export const RUNNER_BUILT_IN = 'built-in';
/** `runner` value of acadus-exp. Kotlin: `RunRecords.ACADUS_EXP`. */
export const RUNNER_ACADUS_EXP = 'acadus-exp';
/** The run record version this port writes. Kotlin: `RunRecords.SCHEMA_VERSION`. */
export const RUN_RECORD_SCHEMA_VERSION = 2;

/**
 * Kotlin: `EnvSignature` in `model/RunRecord.kt`. Kept for readers of version 1; a version 2
 * writer leaves `interpreter_path` out.
 */
export interface EnvSignature {
  python_version?: string | null;
  interpreter_path?: string | null;
  deps_hash?: string | null;
}

/** One entry of `state_history`. Kotlin: `StateEntry`. `at` is an ISO-8601 UTC instant. */
export interface StateEntry {
  state: string;
  at: string;
}

/**
 * What a run's environment is, without a machine path. Only `kind` and `identity` enter the
 * inputs hash; `details` is informational. Kotlin: `EnvironmentIdentity`.
 */
export interface EnvironmentIdentity {
  kind: string;
  identity: string;
  details?: JsonObject | null;
}

/**
 * A run record, version 2 of the format in acadus-exp's `docs/agents/exp/run-format.md`, with the wire names
 * of the file (so `JSON.parse` output is this type and `JSON.stringify` writes it back). Keys that
 * a writer leaves out are optional; the key `timestamp` is always written, as `null` when unknown.
 * Readers and writers must keep keys this type does not name (the schema keeps them). A version 1
 * file is read into this shape with the documented defaults.
 *
 * Kotlin: `RunRecord` in `model/RunRecord.kt`. Defaults when absent: `inputs` `[]`, `artifacts` `[]`,
 * `timed_out` false, `cancelled` false, `outputs_hash` `{}`, `produced_dirty` false, `in_git` true,
 * `tests` `[]`, `runner` `built-in`, `state_history` `[]`, `fingerprint_version` 2 (1 for a version 1 file).
 */
export interface RunRecord {
  schema_version: number;
  run_id: string;
  producer_id: string;
  runner: string;
  state: RunStateName;
  state_history: StateEntry[];
  timestamp: string | null;
  script?: string | null;
  inputs?: string[];
  artifacts?: ArtifactDecl[];
  /** Left out while queued or running and when the command never started. */
  exit_code?: number | null;
  env_signature?: EnvSignature | null;
  duration_ms?: number | null;
  stdout_file?: string | null;
  stderr_file?: string | null;
  timed_out?: boolean;
  cancelled?: boolean;
  inputs_hash?: string | null;
  outputs_hash?: Record<string, string>;
  produced_at_commit?: string | null;
  produced_at?: string | null;
  produced_dirty?: boolean;
  in_git?: boolean;
  repo_root?: string | null;
  tests?: ProducerTest[];
  fingerprint_version?: number;
  target?: JsonObject | null;
  job_id?: string | null;
  scheduler_state?: string | null;
  command?: string[] | null;
  cwd?: string | null;
  host_name?: string | null;
  params?: JsonObject | null;
  seed?: number | null;
  experiment_id?: string | null;
  environment_identity?: EnvironmentIdentity | null;
  stdout_hash?: string | null;
  stderr_hash?: string | null;
  patch_hash?: string | null;
  started_at?: string | null;
  ended_at?: string | null;
}

/** True for a run that ended in `finished`. Kotlin: `RunRecord.isFinished`. */
export function isFinishedRecord(record: Pick<RunRecord, 'state'>): boolean {
  return record.state === RunState.FINISHED;
}
