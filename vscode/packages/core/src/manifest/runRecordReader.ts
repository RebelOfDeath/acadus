import type { JsonObject } from '../model/json';
import { RunState } from '../model/runRecord';
import type { ArtifactDecl } from '../model/provenance';
import { deriveRunState } from '../model/runRecord';
import { runRecordFileSchema } from '../schemas/runRecord';

/**
 * What the graph reads from a run record: enough to list producers declared at run time and to decide
 * whether a newer run supersedes a result. The full reader and writer of run records belong to workstream
 * C1 (`records/`); this view follows the same rules (acadus-exp's `docs/run-format.md`, "Reading a version 1
 * record") and does not write.
 */
export interface RunRecordSummary {
  runId: string;
  producerId: string;
  script: string | null;
  inputs: string[];
  artifacts: ArtifactDecl[];
  state: string;
  /** `timestamp` of the record; a version 1 record without one gets the time in its run id. */
  timestamp: string | null;
  /** `ended_at`; a version 1 record's is its timestamp plus `duration_ms`. */
  endedAt: string | null;
  experimentId: string | null;
  params: JsonObject | null;
  seed: number | null;
  producedAtCommit: string | null;
  /** The record has an `aggregate_of` key: acadus-exp's account of an aggregate, not a run. */
  isAggregate: boolean;
}

/** A run record that cannot be read. `message` follows the wording of the Kotlin `RunRecordException`. */
export class RunRecordReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RunRecordReadError';
  }
}

export function isFinishedSummary(record: Pick<RunRecordSummary, 'state'>): boolean {
  return record.state === RunState.FINISHED;
}

const STAMP_MS = /-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})(?:-\d+)?$/;
const STAMP_S = /-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)(?:-\d+)?$/;

/** The UTC time inside a run id, with or without milliseconds, as an instant. Kotlin: `RunRecords.timeFromRunId`. */
export function timeFromRunId(runId: string): string | null {
  const ms = STAMP_MS.exec(runId);
  if (ms) return `${ms[1]}T${ms[2]}:${ms[3]}:${ms[4]}.${ms[5]}Z`;
  const s = STAMP_S.exec(runId);
  if (s) return `${s[1]}T${s[2]}:${s[3]}:${s[4]}.000Z`;
  return null;
}

const INSTANT =
  /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)(?::(\d\d)(?:\.(\d{1,9}))?)?(Z|[+-]\d\d:\d\d(?::\d\d)?)?$/;

/** An ISO-8601 instant, or a local time with no zone read as UTC, in milliseconds since the epoch. Kotlin: `RunRecords.parseInstant`. */
export function parseInstant(text: string): number | null {
  const m = INSTANT.exec(text.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s = '0', frac = '', zone] = m;
  const millis = Date.UTC(
    Number(y),
    Number(mo) - 1,
    Number(d),
    Number(h),
    Number(mi),
    Number(s),
    Number(frac.padEnd(3, '0').slice(0, 3)),
  );
  if (Number.isNaN(millis)) return null;
  let offset = 0;
  if (zone && zone !== 'Z') {
    const sign = zone.startsWith('-') ? -1 : 1;
    const [oh = '0', om = '0', os = '0'] = zone.slice(1).split(':');
    offset = sign * ((Number(oh) * 60 + Number(om)) * 60 + Number(os)) * 1000;
  }
  return millis - offset;
}

/** `2026-10-31T12:00:00.123Z`, the form every instant of a version 2 record takes. */
export function formatInstant(millis: number): string {
  return new Date(millis).toISOString();
}

function asObject(value: unknown): Record<string, unknown> {
  return value as Record<string, unknown>;
}

/**
 * The record in `text`, whose file is `<fileId>.json` (null when unknown). Throws {@link RunRecordReadError}
 * for text that is not a record: not JSON, an unsupported `schema_version`, no `producer_id`, no run id, or a
 * field of the wrong type.
 */
export function readRunRecord(text: string, fileId: string | null): RunRecordSummary {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new RunRecordReadError(`not valid JSON: ${(error as Error).message}`);
  }
  const parsed = runRecordFileSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const message = issue?.message ?? 'unreadable';
    if (issue && issue.path.length === 0) throw new RunRecordReadError(message);
    if (issue?.path[0] === 'schema_version') throw new RunRecordReadError(message);
    if (issue?.path[0] === 'producer_id')
      throw new RunRecordReadError('the record has no producer_id');
    throw new RunRecordReadError(`the record has a field of the wrong type: ${message}`);
  }
  const data = asObject(parsed.data);
  const version = data['schema_version'] === 2 ? 2 : 1;
  const producerId = data['producer_id'] as string;
  const declaredRunId =
    typeof data['run_id'] === 'string' && data['run_id'] !== '' ? data['run_id'] : null;
  const runId = declaredRunId ?? (fileId !== null && fileId !== '' ? fileId : null);
  if (runId === null) {
    throw new RunRecordReadError('the record has no run_id and no file name to stand in for it');
  }
  const timestampValue = typeof data['timestamp'] === 'string' ? data['timestamp'] : null;
  let state: string;
  let timestamp: string | null;
  let endedAt: string | null;
  if (version === 2) {
    state = data['state'] as string;
    timestamp = timestampValue;
    endedAt = typeof data['ended_at'] === 'string' ? data['ended_at'] : null;
  } else {
    const exit = Number.isInteger(data['exit_code']) ? (data['exit_code'] as number) : 0;
    state = deriveRunState(exit, data['timed_out'] === true, data['cancelled'] === true);
    const given = timestampValue !== null && timestampValue !== '' ? timestampValue : null;
    timestamp = given ?? timeFromRunId(runId);
    const duration = Number.isInteger(data['duration_ms']) ? (data['duration_ms'] as number) : null;
    const start = given !== null ? parseInstant(given) : null;
    endedAt =
      start !== null && duration !== null
        ? formatInstant(start + duration)
        : typeof data['ended_at'] === 'string'
          ? data['ended_at']
          : null;
  }
  return {
    runId,
    producerId,
    script: typeof data['script'] === 'string' ? data['script'] : null,
    inputs: Array.isArray(data['inputs']) ? (data['inputs'] as string[]) : [],
    artifacts: Array.isArray(data['artifacts']) ? (data['artifacts'] as ArtifactDecl[]) : [],
    state,
    timestamp,
    endedAt,
    experimentId: typeof data['experiment_id'] === 'string' ? data['experiment_id'] : null,
    params:
      typeof data['params'] === 'object' && data['params'] !== null
        ? (data['params'] as JsonObject)
        : null,
    seed: typeof data['seed'] === 'number' ? data['seed'] : null,
    producedAtCommit:
      typeof data['produced_at_commit'] === 'string' ? data['produced_at_commit'] : null,
    isAggregate: 'aggregate_of' in data,
  };
}
