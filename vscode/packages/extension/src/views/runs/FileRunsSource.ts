import { runRecordFileSchema, safeParse, type AcadusWorkspace } from '@acadus/core';
import type { RunEntry } from '../ports';

/** The most records the view shows. Kotlin: `take(200)`. */
export const RUNS_LIMIT = 200;

const RUN_LIST_CONCURRENCY = 32;

type Json = Record<string, unknown>;

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function primitiveText(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() === '' ? null : value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

/**
 * The scheduler keys of a record, rendered as `key: value` without knowing them in advance: any top-level key that
 * contains `slurm` or `pending` or starts with `scheduler_`, and the same keys inside the record's `scheduler`
 * object and its target's. Kotlin: `ExpRunSummary.extraStatus`. Null when there are none.
 */
export function schedulerDetail(record: Json): string | null {
  const pairs: string[] = [];
  const scan = (object: Json) => {
    for (const [key, value] of Object.entries(object)) {
      const lower = key.toLowerCase();
      if (!(lower.includes('slurm') || lower.includes('pending') || lower.startsWith('scheduler_')))
        continue;
      const rendered = primitiveText(value);
      if (rendered !== null) pairs.push(`${key.replaceAll('_', ' ')}: ${rendered}`);
    }
  };
  const asObject = (value: unknown): Json | undefined =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Json)
      : undefined;
  scan(record);
  const scheduler = asObject(record['scheduler']);
  if (scheduler) scan(scheduler);
  const targetScheduler = asObject(asObject(record['target'])?.['scheduler']);
  if (targetScheduler) scan(targetScheduler);
  const unique = [...new Set(pairs)];
  return unique.length > 0 ? unique.join(', ') : null;
}

/** The target's name, else its host kind, `local` for the built-in runner. Kotlin: `RunRecordDisplay.targetOf`. */
export function targetOf(record: Json, runner: string): string | null {
  const target = record['target'];
  if (typeof target !== 'object' || target === null || Array.isArray(target)) {
    return runner === 'built-in' ? 'local' : null;
  }
  const object = target as Json;
  const name = primitiveText(object['name']);
  if (name !== null) return name;
  const host = object['host'];
  return typeof host === 'object' && host !== null ? primitiveText((host as Json)['kind']) : null;
}

/** The record as the Runs view shows it, or `undefined` when it is not a readable record. */
export function runEntryFromJson(fileId: string, jsonText: string): RunEntry | undefined {
  let value: unknown;
  try {
    value = JSON.parse(jsonText);
  } catch {
    return undefined;
  }
  const parsed = safeParse(runRecordFileSchema, value);
  if (!parsed.ok) return undefined;
  return runEntryFromRecord(fileId, parsed.value);
}

/** The entry of a record read by core's `RunRecordStore` (or by the schema), with its file name for a missing id. */
export function runEntryFromRecord(fileId: string, record: Json): RunEntry {
  const runner = text(record['runner']) ?? 'built-in';
  const exitCode = typeof record['exit_code'] === 'number' ? record['exit_code'] : null;
  const timedOut = record['timed_out'] === true;
  const cancelled = record['cancelled'] === true;
  const state =
    text(record['state']) ??
    (cancelled ? 'cancelled' : timedOut || (exitCode ?? 0) !== 0 ? 'failed' : 'finished');
  return {
    runId: text(record['run_id']) ?? fileId,
    producerId: text(record['producer_id']) ?? '',
    script: text(record['script']),
    timestamp: text(record['timestamp']),
    state,
    exitCode,
    timedOut,
    runner,
    target: targetOf(record, runner),
    detail: schedulerDetail(record),
    durationMs: typeof record['duration_ms'] === 'number' ? record['duration_ms'] : null,
    stdoutFile: text(record['stdout_file']),
    stderrFile: text(record['stderr_file']),
  };
}

/**
 * Reads `.acadus/runs/*.json` through the file system seam. Used until C1's `RunRecordStore.list` lands (the
 * adapter then maps its records to {@link RunEntry}). Records that fail to parse are skipped, as in Kotlin.
 */
export async function listRunEntries(
  workspace: AcadusWorkspace,
  limit = RUNS_LIMIT,
): Promise<RunEntry[]> {
  const fs = workspace.platform.fs;
  const dir = workspace.resolve('.acadus', 'runs');
  let names: string[];
  try {
    names = (await fs.readDir(dir))
      .filter((e) => e.type !== 'directory' && e.name.endsWith('.json'))
      .map((e) => e.name);
  } catch {
    return [];
  }
  const entries: RunEntry[] = [];
  for (let i = 0; i < names.length; i += RUN_LIST_CONCURRENCY) {
    const batch = await Promise.all(
      names.slice(i, i + RUN_LIST_CONCURRENCY).map(async (name) => {
        try {
          return runEntryFromJson(
            name.slice(0, -'.json'.length),
            await fs.readText(workspace.resolve('.acadus', 'runs', name)),
          );
        } catch {
          return undefined;
        }
      }),
    );
    for (const entry of batch) if (entry) entries.push(entry);
  }
  entries.sort((a, b) => (b.timestamp ?? '').localeCompare(a.timestamp ?? ''));
  return entries.slice(0, limit);
}

/** Whether any record is queued or running, reading files only. */
export async function hasActiveRuns(workspace: AcadusWorkspace): Promise<boolean> {
  return (await listRunEntries(workspace, Number.MAX_SAFE_INTEGER)).some(
    (entry) => entry.state === 'queued' || entry.state === 'running',
  );
}
