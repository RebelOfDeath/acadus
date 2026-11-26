import type { JsonObject, JsonValue } from '../model/json';
import type { ArtifactDecl, ProducerTest } from '../model/provenance';
import {
  canMove,
  deriveRunState,
  type EnvironmentIdentity,
  type EnvSignature,
  isRunState,
  isTerminalState,
  RUN_RECORD_SCHEMA_VERSION,
  RUNNER_BUILT_IN,
  RunState,
  type RunRecord,
  type StateEntry,
} from '../model/runRecord';
import { kotlinToIntOrNull } from '../runformat/kotlinText';
import { formatInstant, parseInstant, timeFromRunId } from './instants';
import { prettyJson } from './prettyJson';

/** A run record that cannot be read, or a change the lifecycle does not allow. Kotlin: `RunRecordException`. */
export class RunRecordError extends Error {
  override readonly name = 'RunRecordError';
}

/**
 * The keys of a run record that this reader knows, in the order a writer emits them (the order of the properties of
 * Kotlin's `RunRecord`). Any other key of a file is kept as it is and written after these.
 */
export const KNOWN_RECORD_KEYS: readonly string[] = [
  'schema_version',
  'producer_id',
  'script',
  'inputs',
  'artifacts',
  'exit_code',
  'env_signature',
  'timestamp',
  'duration_ms',
  'stdout_file',
  'stderr_file',
  'timed_out',
  'cancelled',
  'run_id',
  'inputs_hash',
  'outputs_hash',
  'produced_at_commit',
  'produced_at',
  'produced_dirty',
  'in_git',
  'repo_root',
  'tests',
  'runner',
  'state',
  'state_history',
  'fingerprint_version',
  'target',
  'job_id',
  'command',
  'cwd',
  'host_name',
  'params',
  'seed',
  'experiment_id',
  'environment_identity',
  'stdout_hash',
  'stderr_hash',
  'patch_hash',
  'started_at',
  'ended_at',
];
const KNOWN = new Set(KNOWN_RECORD_KEYS);

type Raw = Record<string, unknown>;

function isObject(value: unknown): value is Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The version a file declares: 1 when it has no `schema_version` (or one that does not read as an integer, as
 * Kotlin's `intOrNull` has it). `undefined` for text that is not a record object. Kotlin: `RunRecords.readVersion`.
 */
export function readRunRecordVersion(text: string): number | undefined {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isObject(root)) return undefined;
  const version = root['schema_version'];
  if (typeof version === 'number' && Number.isInteger(version)) return version;
  if (typeof version === 'string') return kotlinToIntOrNull(version) ?? 1;
  return 1;
}

/** `{kind: bare, identity: "lock=<deps_hash>;python=<python_version>"}` from a version 1 signature, or `null`. Kotlin: `identityFromSignature`. */
export function identityFromSignature(
  signature: EnvSignature | null | undefined,
): EnvironmentIdentity | null {
  if (signature === null || signature === undefined) return null;
  const parts: string[] = [];
  if (signature.deps_hash) parts.push(`lock=${signature.deps_hash}`);
  if (signature.python_version) parts.push(`python=${signature.python_version}`);
  return parts.length === 0 ? null : { kind: 'bare', identity: parts.join(';') };
}

// --- decoding -------------------------------------------------------------------------------------

function wrongType(field: string, expected: string): never {
  throw new RunRecordError(
    `the record has a field of the wrong type: '${field}' is not ${expected}`,
  );
}

function str(value: unknown, field: string): string {
  if (typeof value !== 'string') return wrongType(field, 'a string');
  return value;
}

function optStr(value: unknown, field: string): string | undefined {
  return value === undefined || value === null ? undefined : str(value, field);
}

function int(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) return wrongType(field, 'an integer');
  return value;
}

function bool(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') return wrongType(field, 'a boolean');
  return value;
}

function list(value: unknown, field: string): unknown[] {
  if (!Array.isArray(value)) return wrongType(field, 'a list');
  return value;
}

function obj(value: unknown, field: string): Raw {
  if (!isObject(value)) return wrongType(field, 'an object');
  return value;
}

function strings(value: unknown, field: string): string[] {
  return list(value, field).map((item) => str(item, field));
}

function decodeArtifact(value: unknown): ArtifactDecl {
  const o = obj(value, 'artifacts');
  const kind = o['kind'];
  if (kind !== 'figure' && kind !== 'value')
    return wrongType('artifacts.kind', "'figure' or 'value'");
  const out: ArtifactDecl = {
    id: str(o['id'], 'artifacts.id'),
    kind,
    path: str(o['path'], 'artifacts.path'),
  };
  const selector = optStr(o['selector'], 'artifacts.selector');
  const format = optStr(o['format'], 'artifacts.format');
  if (selector !== undefined) out.selector = selector;
  if (format !== undefined) out.format = format;
  return out;
}

function decodeTest(value: unknown): ProducerTest {
  const o = obj(value, 'tests');
  const out: ProducerTest = {
    idea: str(o['idea'], 'tests.idea'),
    version: int(o['version'], 'tests.version'),
  };
  const kb = optStr(o['kb'], 'tests.kb');
  return kb === undefined ? out : { kb, ...out };
}

function decodeEnvSignature(value: unknown): EnvSignature {
  const o = obj(value, 'env_signature');
  const out: EnvSignature = {};
  for (const key of ['python_version', 'interpreter_path', 'deps_hash'] as const) {
    const v = optStr(o[key], `env_signature.${key}`);
    if (v !== undefined) out[key] = v;
  }
  return out;
}

function decodeIdentity(value: unknown): EnvironmentIdentity {
  const o = obj(value, 'environment_identity');
  const out: EnvironmentIdentity = {
    kind: str(o['kind'], 'environment_identity.kind'),
    identity: str(o['identity'], 'environment_identity.identity'),
  };
  if (o['details'] !== undefined && o['details'] !== null) {
    out.details = obj(o['details'], 'environment_identity.details') as JsonObject;
  }
  return out;
}

function decodeHistory(value: unknown): StateEntry[] {
  return list(value, 'state_history').map((item) => {
    const o = obj(item, 'state_history');
    return { state: str(o['state'], 'state_history.state'), at: str(o['at'], 'state_history.at') };
  });
}

/** Decode the known keys of `d` (nulls already dropped) into a record with the defaults of Kotlin's `RunRecord` filled in. */
function decodeRecord(d: Raw): RunRecord {
  const record: Raw = {};
  const set = (key: string, value: unknown): void => {
    if (value !== undefined) record[key] = value;
  };
  set('schema_version', RUN_RECORD_SCHEMA_VERSION);
  set('producer_id', str(d['producer_id'], 'producer_id'));
  set('script', optStr(d['script'], 'script'));
  set('inputs', d['inputs'] === undefined ? [] : strings(d['inputs'], 'inputs'));
  set(
    'artifacts',
    d['artifacts'] === undefined ? [] : list(d['artifacts'], 'artifacts').map(decodeArtifact),
  );
  set('exit_code', d['exit_code'] === undefined ? undefined : int(d['exit_code'], 'exit_code'));
  const signature =
    d['env_signature'] === undefined ? undefined : decodeEnvSignature(d['env_signature']);
  set('env_signature', signature);
  set('timestamp', optStr(d['timestamp'], 'timestamp'));
  set(
    'duration_ms',
    d['duration_ms'] === undefined ? undefined : int(d['duration_ms'], 'duration_ms'),
  );
  set('stdout_file', optStr(d['stdout_file'], 'stdout_file'));
  set('stderr_file', optStr(d['stderr_file'], 'stderr_file'));
  set('timed_out', d['timed_out'] === undefined ? false : bool(d['timed_out'], 'timed_out'));
  set('cancelled', d['cancelled'] === undefined ? false : bool(d['cancelled'], 'cancelled'));
  set('run_id', optStr(d['run_id'], 'run_id'));
  set('inputs_hash', optStr(d['inputs_hash'], 'inputs_hash'));
  const outputs: Record<string, string> = {};
  if (d['outputs_hash'] !== undefined) {
    for (const [key, value] of Object.entries(obj(d['outputs_hash'], 'outputs_hash'))) {
      outputs[key] = str(value, 'outputs_hash');
    }
  }
  set('outputs_hash', outputs);
  set('produced_at_commit', optStr(d['produced_at_commit'], 'produced_at_commit'));
  set('produced_at', optStr(d['produced_at'], 'produced_at'));
  set(
    'produced_dirty',
    d['produced_dirty'] === undefined ? false : bool(d['produced_dirty'], 'produced_dirty'),
  );
  set('in_git', d['in_git'] === undefined ? true : bool(d['in_git'], 'in_git'));
  set('repo_root', optStr(d['repo_root'], 'repo_root'));
  set('tests', d['tests'] === undefined ? [] : list(d['tests'], 'tests').map(decodeTest));
  set('runner', d['runner'] === undefined ? RUNNER_BUILT_IN : str(d['runner'], 'runner'));
  const timedOut = record['timed_out'] as boolean;
  const cancelled = record['cancelled'] as boolean;
  const exitCode = record['exit_code'] as number | undefined;
  set(
    'state',
    d['state'] === undefined
      ? deriveRunState(exitCode ?? 0, timedOut, cancelled)
      : str(d['state'], 'state'),
  );
  set('state_history', d['state_history'] === undefined ? [] : decodeHistory(d['state_history']));
  set(
    'fingerprint_version',
    d['fingerprint_version'] === undefined
      ? 2
      : int(d['fingerprint_version'], 'fingerprint_version'),
  );
  set('target', d['target'] === undefined ? undefined : obj(d['target'], 'target'));
  set('job_id', optStr(d['job_id'], 'job_id'));
  set('command', d['command'] === undefined ? undefined : strings(d['command'], 'command'));
  set('cwd', optStr(d['cwd'], 'cwd'));
  set('host_name', optStr(d['host_name'], 'host_name'));
  set('params', d['params'] === undefined ? undefined : obj(d['params'], 'params'));
  set('seed', d['seed'] === undefined ? undefined : int(d['seed'], 'seed'));
  set('experiment_id', optStr(d['experiment_id'], 'experiment_id'));
  set(
    'environment_identity',
    d['environment_identity'] === undefined
      ? (identityFromSignature(signature) ?? undefined)
      : decodeIdentity(d['environment_identity']),
  );
  set('stdout_hash', optStr(d['stdout_hash'], 'stdout_hash'));
  set('stderr_hash', optStr(d['stderr_hash'], 'stderr_hash'));
  set('patch_hash', optStr(d['patch_hash'], 'patch_hash'));
  set('started_at', optStr(d['started_at'], 'started_at'));
  set('ended_at', optStr(d['ended_at'], 'ended_at'));
  return record as unknown as RunRecord;
}

/** The version 1 values of the spec's table, written into a copy of `d` so decoding fills in the rest. */
function version1Defaults(d: Raw, runId: string): Raw {
  const exitRaw = d['exit_code'];
  const exit =
    typeof exitRaw === 'number' && Number.isInteger(exitRaw)
      ? exitRaw
      : typeof exitRaw === 'string'
        ? (kotlinToIntOrNull(exitRaw) ?? 0)
        : 0;
  const timedOut = d['timed_out'] === true || d['timed_out'] === 'true';
  const cancelled = d['cancelled'] === true || d['cancelled'] === 'true';
  const state = deriveRunState(exit, timedOut, cancelled);
  const timestampRaw = d['timestamp'];
  const timestamp =
    typeof timestampRaw === 'string' || typeof timestampRaw === 'number'
      ? String(timestampRaw)
      : undefined;
  const nonEmptyTimestamp = timestamp !== undefined && timestamp.length > 0 ? timestamp : undefined;
  const started = nonEmptyTimestamp ?? timeFromRunId(runId) ?? undefined;
  const durationRaw = d['duration_ms'];
  const duration =
    typeof durationRaw === 'number' && Number.isInteger(durationRaw)
      ? durationRaw
      : typeof durationRaw === 'string' && /^[+-]?[0-9]+$/.test(durationRaw)
        ? Number(durationRaw)
        : undefined;
  let ended: string | undefined;
  if (nonEmptyTimestamp !== undefined && duration !== undefined) {
    const start = parseInstant(nonEmptyTimestamp);
    if (start !== null) ended = formatInstant(start + duration);
  }
  const historyAt = ended ?? started;
  const m: Raw = { ...d };
  m['run_id'] = runId;
  m['schema_version'] = RUN_RECORD_SCHEMA_VERSION;
  m['runner'] = RUNNER_BUILT_IN;
  m['exit_code'] = exit;
  m['state'] = state;
  m['fingerprint_version'] = 1;
  if (started !== undefined) {
    m['timestamp'] = started;
    m['started_at'] = started;
  }
  if (ended !== undefined) m['ended_at'] = ended;
  m['state_history'] = historyAt === undefined ? [] : [{ state, at: historyAt }];
  delete m['environment_identity'];
  return m;
}

/**
 * The record in `text`, whose file is `<fileId>.json` (`undefined` when unknown). A record without `schema_version`
 * is version 1 and loads with the defaults of the spec's "Reading a version 1 record". Keys this reader does not know
 * stay on the returned object, so a rewrite keeps them. Throws a {@link RunRecordError} for text that is not a
 * record, an unsupported `schema_version`, a record without `producer_id`, one with no run id at all, a version 2
 * record that lacks a required key, a state outside the six, and a field of the wrong type. Kotlin: `RunRecords.parse`.
 */
export function parseRunRecord(text: string, fileId?: string | null): RunRecord {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch (error) {
    throw new RunRecordError(`not valid JSON: ${(error as Error).message}`);
  }
  if (!isObject(root)) throw new RunRecordError('a run record is a JSON object');
  // A JSON null reads like an absent key.
  const d: Raw = {};
  for (const [key, value] of Object.entries(root)) if (value !== null) d[key] = value;

  const versionElement = d['schema_version'];
  const version =
    versionElement === undefined
      ? 1
      : typeof versionElement === 'number' && Number.isInteger(versionElement)
        ? versionElement
        : null;
  if (version !== 1 && version !== 2) {
    throw new RunRecordError(`unsupported schema_version ${JSON.stringify(versionElement)}`);
  }
  const producer = d['producer_id'];
  if (typeof producer !== 'string') throw new RunRecordError('the record has no producer_id');
  const idFromRecord = d['run_id'];
  const runId =
    typeof idFromRecord === 'string' && idFromRecord.length > 0
      ? idFromRecord
      : fileId !== undefined && fileId !== null && fileId.length > 0
        ? fileId
        : undefined;
  if (runId === undefined) {
    throw new RunRecordError('the record has no run_id and no file name to stand in for it');
  }

  const extra: Raw = {};
  const known: Raw = {};
  for (const [key, value] of Object.entries(d)) (KNOWN.has(key) ? known : extra)[key] = value;
  if (version === 2) {
    for (const required of ['runner', 'state', 'state_history', 'timestamp']) {
      if (!(required in root)) throw new RunRecordError(`a version 2 record needs '${required}'`);
    }
    const state = d['state'];
    if (typeof state !== 'string' || !isRunState(state)) {
      throw new RunRecordError(
        `'${typeof state === 'string' ? state : 'null'}' is not a run state`,
      );
    }
  }
  const prepared = version === 2 ? { ...known, run_id: runId } : version1Defaults(known, runId);
  const record = decodeRecord(prepared) as unknown as Raw;
  for (const [key, value] of Object.entries(extra)) record[key] = value;
  return record as unknown as RunRecord;
}

// --- encoding -------------------------------------------------------------------------------------

/**
 * The record as version 2 JSON with a four-space indent and a trailing newline, as the Kotlin plugin writes it:
 * known keys in the order of its `RunRecord` (defaults written, absent values left out), `exit_code` left out when
 * there is none, the key `timestamp` always there (`null` when unknown), then keys this reader does not know.
 * Kotlin: `RunRecords.encode`.
 */
export function encodeRunRecord(record: RunRecord): string {
  const source = record as unknown as Raw;
  const get = (key: string, fallback?: unknown): unknown => {
    const value = source[key];
    return value === undefined || value === null ? fallback : value;
  };
  const defaults: Raw = {
    schema_version: RUN_RECORD_SCHEMA_VERSION,
    inputs: [],
    artifacts: [],
    timed_out: false,
    cancelled: false,
    outputs_hash: {},
    produced_dirty: false,
    in_git: true,
    tests: [],
    runner: RUNNER_BUILT_IN,
    state_history: [],
    fingerprint_version: 2,
    state: deriveRunState(
      (source['exit_code'] as number | null | undefined) ?? 0,
      source['timed_out'] === true,
      source['cancelled'] === true,
    ),
  };
  const out: Record<string, JsonValue | undefined> = {};
  for (const key of KNOWN_RECORD_KEYS) {
    if (key === 'timestamp') {
      const timestamp = source['timestamp'];
      if (timestamp !== undefined && timestamp !== null) out[key] = timestamp as string;
      continue;
    }
    const value = get(key, defaults[key]);
    if (value !== undefined) out[key] = cleanValue(key, value);
  }
  // `timestamp` is a required key of version 2, though its value may be null: it goes after the known keys.
  if (out['timestamp'] === undefined) out['timestamp'] = null;
  for (const [key, value] of Object.entries(source)) {
    if (!KNOWN.has(key) && !(key in out) && value !== undefined) out[key] = value as JsonValue;
  }
  return `${prettyJson(out as JsonObject)}\n`;
}

/** Nested objects of a record are written with the keys the Kotlin classes have, in their order, and no nulls. */
function cleanValue(key: string, value: unknown): JsonValue {
  switch (key) {
    case 'artifacts':
      return (value as ArtifactDecl[]).map((a) =>
        pick(a as unknown as Raw, ['id', 'kind', 'path', 'selector', 'format']),
      );
    case 'tests':
      return (value as ProducerTest[]).map((t) =>
        pick(t as unknown as Raw, ['kb', 'idea', 'version']),
      );
    case 'env_signature':
      return pick(value as Raw, ['python_version', 'interpreter_path', 'deps_hash']);
    case 'state_history':
      return (value as StateEntry[]).map((e) => pick(e as unknown as Raw, ['state', 'at']));
    case 'environment_identity':
      return pick(value as Raw, ['kind', 'identity', 'details']);
    default:
      return value as JsonValue;
  }
}

function pick(source: Raw, keys: string[]): JsonObject {
  const out: JsonObject = {};
  for (const key of keys) {
    const value = source[key];
    if (value !== undefined && value !== null) out[key] = value as JsonValue;
  }
  return out;
}

// --- lifecycle ------------------------------------------------------------------------------------

export interface TransitionOptions {
  /** The time of the move. Default: now. */
  at?: Date | number;
  /** Replaces the record's exit code first. Pass `null` for a command that never started. */
  exitCode?: number | null;
  timedOut?: boolean;
  cancelled?: boolean;
}

/**
 * `record` after moving to `to`: the state is appended to `state_history`, `started_at` is set on the first
 * `running`, `ended_at` and `duration_ms` on a terminal state, and `cancelled` on `cancelled`. `exitCode`,
 * `timedOut` and `cancelled` replace the record's values first. Throws a {@link RunRecordError} for a move the
 * lifecycle does not allow (including a move to the state the run is in) or a state that contradicts the exit code.
 * The record passed in is not changed. Kotlin: `RunRecords.transition`.
 */
export function transitionRunRecord(
  record: RunRecord,
  to: string,
  options: TransitionOptions = {},
): RunRecord {
  const at = options.at ?? Date.now();
  const atMs = typeof at === 'number' ? at : at.getTime();
  const exitCode = options.exitCode === undefined ? (record.exit_code ?? null) : options.exitCode;
  const timedOut = options.timedOut ?? record.timed_out ?? false;
  const cancelled = options.cancelled ?? record.cancelled ?? false;
  if (!isRunState(to)) {
    throw new RunRecordError(`'${to}' is not a run state (${RunState.ALL.join(', ')})`);
  }
  if (!canMove(record.state, to)) {
    throw new RunRecordError(`a run in state '${record.state}' cannot move to '${to}'`);
  }
  if (to === RunState.FINISHED && ((exitCode ?? 0) !== 0 || timedOut || cancelled)) {
    throw new RunRecordError(
      'a finished run has exit code 0 and is neither timed out nor cancelled',
    );
  }
  if (to === RunState.FAILED && exitCode === 0 && !timedOut) {
    throw new RunRecordError('a failed run has a nonzero exit code, timed out, or never started');
  }
  const stamp = formatInstant(atMs);
  const next: RunRecord = {
    ...record,
    state: to,
    state_history: [...(record.state_history ?? []), { state: to, at: stamp }],
    timed_out: timedOut,
    cancelled: cancelled || to === RunState.CANCELLED,
  };
  if (exitCode === null) delete next.exit_code;
  else next.exit_code = exitCode;
  if (to === RunState.RUNNING && (next.started_at === undefined || next.started_at === null))
    next.started_at = stamp;
  if (isTerminalState(to)) {
    const started =
      next.started_at === undefined || next.started_at === null
        ? null
        : parseInstant(next.started_at);
    next.ended_at = stamp;
    if (next.duration_ms === undefined || next.duration_ms === null) {
      if (started !== null) next.duration_ms = Math.max(0, atMs - started);
    }
  }
  return next;
}
