import type { Producer } from '../model/provenance';
import type { EnvironmentIdentity, EnvSignature, RunRecord } from '../model/runRecord';
import { RUNNER_BUILT_IN, RunState } from '../model/runRecord';
import { sha256Hash } from '../node/hash';
import type { RunFingerprint } from '../runformat/RunFingerprinter';
import { formatInstant } from './instants';
import { transitionRunRecord } from './RunRecords';

/**
 * The record of a built-in run at each step of its life (RUN-08), as `ExecutionService.runBuiltIn` writes it. The runner (C5)
 * claims the id with `RunRecordStore.claimRunId`, writes {@link runningRecord} before it starts the process, replaces it with
 * {@link finishedRecord} when the process has ended, or with {@link interruptedRecord} when it could not start or was
 * interrupted. Every write goes through `RunRecordStore.write`, which is atomic.
 */

/** `python_version` and `deps_hash` of the identity `lock=<hash>;python=<version>`, for readers of version 1. Kotlin: `ExecutionService.signatureOf`. */
export function envSignatureOf(environment: EnvironmentIdentity): EnvSignature {
  const pairs = new Map<string, string>();
  for (const part of environment.identity.split(';')) {
    const at = part.indexOf('=');
    if (at >= 0) pairs.set(part.slice(0, at), part.slice(at + 1));
  }
  const signature: EnvSignature = {};
  const python = pairs.get('python');
  const lock = pairs.get('lock');
  if (python !== undefined && python !== 'unknown') signature.python_version = python;
  if (lock !== undefined) signature.deps_hash = lock;
  return signature;
}

export interface RunningRecordParts {
  readonly producer: Producer;
  /** The id the runner claimed. */
  readonly runId: string;
  readonly startedAt: Date | number;
  readonly environment: EnvironmentIdentity;
  /** The argument vector that is run. */
  readonly command: readonly string[];
  /** The working directory of the process. */
  readonly cwd: string;
  readonly hostName?: string | null;
}

/**
 * The record written before the process starts: state `running`, one state history entry, `started_at`, the producer's
 * declaration as the manifest has it now (an export reads it from here), the environment identity and its version 1
 * signature, and fingerprint version 2. There is no exit code yet.
 */
export function runningRecord(parts: RunningRecordParts): RunRecord {
  const stamp = formatInstant(parts.startedAt);
  const { producer } = parts;
  const record: RunRecord = {
    schema_version: 2,
    run_id: parts.runId,
    producer_id: producer.id,
    runner: RUNNER_BUILT_IN,
    state: RunState.RUNNING,
    state_history: [{ state: RunState.RUNNING, at: stamp }],
    timestamp: stamp,
    script: producer.script,
    inputs: [...producer.inputs],
    artifacts: producer.artifacts.map((a) => ({ ...a })),
    env_signature: envSignatureOf(parts.environment),
    tests: producer.tests.map((t) => ({ ...t })),
    fingerprint_version: 2,
    command: [...parts.command],
    cwd: parts.cwd,
    environment_identity: parts.environment,
    started_at: stamp,
  };
  if (parts.hostName !== undefined && parts.hostName !== null && parts.hostName.length > 0)
    record.host_name = parts.hostName;
  return record;
}

export interface RunOutcome {
  /** The exit code of the process. */
  readonly exitCode: number;
  readonly timedOut: boolean;
  readonly cancelled: boolean;
  readonly endedAt: Date | number;
  /** The bytes the command wrote to standard output, exactly (the log file's content). */
  readonly stdout: Uint8Array;
  readonly stderr: Uint8Array;
  /** `null` when the fingerprint could not be computed: the record is then written without it and cannot be exported. */
  readonly fingerprint: RunFingerprint | null;
}

/** The state a finished process ends in: `cancelled`, `failed` for a timeout or a nonzero exit code, else `finished`. */
export function outcomeState(
  outcome: Pick<RunOutcome, 'exitCode' | 'timedOut' | 'cancelled'>,
): string {
  if (outcome.cancelled) return RunState.CANCELLED;
  if (outcome.timedOut || outcome.exitCode !== 0) return RunState.FAILED;
  return RunState.FINISHED;
}

/**
 * The record of a run whose process has ended: the exit code, the duration, `stdout_file` and `stderr_file` only for a
 * stream that has bytes (the runner deletes an empty log), `stdout_hash` and `stderr_hash` of the exact bytes (an empty stream has
 * the hash of no bytes), the fingerprint of RUN-10, and the state of {@link outcomeState}.
 */
export function finishedRecord(running: RunRecord, outcome: RunOutcome): RunRecord {
  const startedMs = Date.parse(running.started_at ?? running.timestamp ?? '');
  const endedMs = typeof outcome.endedAt === 'number' ? outcome.endedAt : outcome.endedAt.getTime();
  const fingerprint = outcome.fingerprint;
  const next: RunRecord = {
    ...running,
    duration_ms: Number.isNaN(startedMs) ? undefined : endedMs - startedMs,
    stdout_hash: sha256Hash(outcome.stdout),
    stderr_hash: sha256Hash(outcome.stderr),
    outputs_hash: fingerprint?.outputsHash ?? {},
    produced_dirty: fingerprint?.dirty ?? false,
    in_git: fingerprint?.inGit ?? true,
  };
  if (next.duration_ms === undefined) delete next.duration_ms;
  if (outcome.stdout.length > 0) next.stdout_file = `${running.run_id}.out`;
  if (outcome.stderr.length > 0) next.stderr_file = `${running.run_id}.err`;
  if (fingerprint !== null) {
    next.inputs_hash = fingerprint.inputsHash;
    if (fingerprint.commit !== null) next.produced_at_commit = fingerprint.commit;
    next.produced_at = fingerprint.producedAt;
    if (fingerprint.repoRoot !== null) next.repo_root = fingerprint.repoRoot;
    if (fingerprint.patchHash !== null) next.patch_hash = fingerprint.patchHash;
  }
  return transitionRunRecord(next, outcomeState(outcome), {
    at: endedMs,
    exitCode: outcome.exitCode,
    timedOut: outcome.timedOut,
    cancelled: outcome.cancelled,
  });
}

/**
 * A run that did not get to write its final record (the command could not start, or the run was interrupted) ends `failed`
 * or `cancelled` with what the `running` record already says and no exit code, so that no record stays `running` for a run
 * that is over. Kotlin: `ExecutionService.failRunning`.
 */
export function interruptedRecord(
  running: RunRecord,
  state: 'failed' | 'cancelled',
  at: Date | number,
): RunRecord {
  return transitionRunRecord(running, state, {
    at,
    exitCode: null,
    cancelled: state === RunState.CANCELLED,
  });
}
