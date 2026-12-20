import path from 'node:path';
import type { FileSystem } from '../contracts/fs';
import {
  IMPLEMENTATION_FORMAT,
  type ImplementationRecord,
  type ImplementationStateName,
  type RecordCheck,
} from '../model/implementation';

/**
 * Reading and writing `.acadus/implementations/<id>.json`, format `acadus-implementation/1`, which acadus-exp
 * owns (its `docs/agents/exp/implementations.md`). Kotlin: `implementation/ImplementationRecord.kt`.
 */

export const IMPLEMENTATIONS_DIR = '.acadus/implementations';

/** `.acadus/implementations/<id>.json`, project-relative with `/`. */
export function recordPath(id: string): string {
  return `${IMPLEMENTATIONS_DIR}/${id}.json`;
}

/** The absolute path of the record `id` in the checkout at `base`. */
export function recordFile(base: string, id: string): string {
  return path.join(base, ...IMPLEMENTATIONS_DIR.split('/'), `${id}.json`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nullableText(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  return typeof value === 'string' ? value : undefined;
}

function textList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.every((item) => typeof item === 'string') ? value : undefined;
}

/**
 * Decodes the parsed JSON of a record, or `undefined` when it is not one. Unknown keys are ignored.
 * Kotlin's reader refuses a record without `head_commit`, `ended_at`, `agent.model` or `check.message`; this
 * one reads a missing value as null, since acadus-exp's schema allows that for `message` and `model`.
 */
export function decodeRecord(value: unknown): ImplementationRecord | undefined {
  if (!isRecord(value)) return undefined;
  const { id, plan, idea, agent, branch, base_commit, state, created_at, checks } = value;
  if (typeof id !== 'string' || typeof plan !== 'string' || typeof branch !== 'string') {
    return undefined;
  }
  if (typeof base_commit !== 'string' || typeof state !== 'string') return undefined;
  if (typeof created_at !== 'string') return undefined;
  if (!isRecord(idea) || typeof idea['idea'] !== 'string') return undefined;
  const version = idea['version'];
  if (typeof version !== 'number' || !Number.isInteger(version)) return undefined;
  const kb = nullableText(idea['kb']);
  if (kb === undefined) return undefined;
  if (!isRecord(agent) || typeof agent['job_id'] !== 'string') return undefined;
  if (typeof agent['engine'] !== 'string') return undefined;
  const model = nullableText(agent['model']);
  if (model === undefined) return undefined;
  const head = nullableText(value['head_commit']);
  const ended = nullableText(value['ended_at']);
  if (head === undefined || ended === undefined) return undefined;
  const producers = textList(value['producers']);
  if (producers === undefined) return undefined;
  const suggestions = value['suggestions'] === undefined ? [] : textList(value['suggestions']);
  if (suggestions === undefined) return undefined;
  if (!Array.isArray(checks)) return undefined;
  const decodedChecks: RecordCheck[] = [];
  for (const item of checks as unknown[]) {
    if (!isRecord(item) || typeof item['check'] !== 'string') return undefined;
    if (typeof item['status'] !== 'string') return undefined;
    const message = nullableText(item['message']);
    if (message === undefined) return undefined;
    decodedChecks.push({
      check: item['check'],
      status: item['status'] as RecordCheck['status'],
      message,
    });
  }
  const format = value['format'];
  if (format !== undefined && typeof format !== 'string') return undefined;
  return {
    format: format ?? IMPLEMENTATION_FORMAT,
    id,
    plan,
    idea: { idea: idea['idea'], version, kb },
    agent: { job_id: agent['job_id'], engine: agent['engine'], model },
    branch,
    base_commit,
    head_commit: head,
    producers,
    checks: decodedChecks,
    suggestions,
    state: state as ImplementationStateName,
    created_at,
    ended_at: ended,
  };
}

/**
 * The text Kotlin writes: pretty JSON with four-space indents, every key in class order, every default and
 * every null written, and a final line end.
 */
export function encodeRecord(record: ImplementationRecord): string {
  const ordered = {
    format: record.format,
    id: record.id,
    plan: record.plan,
    idea: { idea: record.idea.idea, version: record.idea.version, kb: record.idea.kb ?? null },
    agent: {
      job_id: record.agent.job_id,
      engine: record.agent.engine,
      model: record.agent.model ?? null,
    },
    branch: record.branch,
    base_commit: record.base_commit,
    head_commit: record.head_commit,
    producers: record.producers,
    checks: record.checks.map((check) => ({
      check: check.check,
      status: check.status,
      message: check.message ?? null,
    })),
    suggestions: record.suggestions ?? [],
    state: record.state,
    created_at: record.created_at,
    ended_at: record.ended_at,
  };
  return `${JSON.stringify(ordered, null, 4)}\n`;
}

/** The record in `file`, or `undefined` when the file is missing, not JSON, or not a record. */
export async function readRecordFile(
  fs: FileSystem,
  file: string,
): Promise<ImplementationRecord | undefined> {
  try {
    return decodeRecord(JSON.parse(await fs.readText(file)) as unknown);
  } catch {
    return undefined;
  }
}

/** Writes the record to `<base>/.acadus/implementations/<id>.json`, atomically. Returns the path. */
export async function writeRecord(
  fs: FileSystem,
  base: string,
  record: ImplementationRecord,
): Promise<string> {
  const target = recordFile(base, record.id);
  await fs.writeFileAtomic(target, encodeRecord(record));
  return target;
}

/** All records under `base`, newest first by creation time. A file that does not decode is skipped. */
export async function allRecords(fs: FileSystem, base: string): Promise<ImplementationRecord[]> {
  const dir = path.join(base, ...IMPLEMENTATIONS_DIR.split('/'));
  let entries;
  try {
    entries = await fs.readDir(dir);
  } catch {
    return [];
  }
  const records: ImplementationRecord[] = [];
  for (const entry of entries.filter((e) => e.name.endsWith('.json')).sort(byName)) {
    const record = await readRecordFile(fs, path.join(dir, entry.name));
    if (record) records.push(record);
  }
  return records.sort((a, b) =>
    a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0,
  );
}

function byName(a: { name: string }, b: { name: string }): number {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}
