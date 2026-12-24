import path from 'node:path';
import type { FileSystem } from '../contracts/fs';
import { AGENT_JOB_RECORD_SCHEMA, type AgentJobRecord } from '../model/agents';

/** Replaces every occurrence of a non-blank secret in `text` with `***`. Kotlin: `AgentJobRecord.redact`. */
export function redactSecrets(
  text: string | null | undefined,
  secrets: Iterable<string>,
): string | null {
  if (text === null || text === undefined) return null;
  let result = text;
  for (const secret of secrets) {
    if (secret.trim() !== '') result = result.split(secret).join('***');
  }
  return result;
}

/** `java.time.Instant.toString()` for a time given in milliseconds: no fraction when it is zero. */
export function javaInstant(ms: number): string {
  return new Date(ms).toISOString().replace(/\.000Z$/, 'Z');
}

/** `Double.toString()` of Java and Kotlin: at least one fraction digit, and scientific notation outside 1e-3 to 1e7. */
export function kotlinDouble(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  if (value === 0) return Object.is(value, -0) ? '-0.0' : '0.0';
  const abs = Math.abs(value);
  if (abs >= 1e-3 && abs < 1e7) {
    const text = String(value);
    return text.includes('.') ? text : `${text}.0`;
  }
  const [mantissa = '', exponent = '0'] = value.toExponential().split('e');
  const digits = mantissa.includes('.') ? mantissa : `${mantissa}.0`;
  return `${digits}E${Number(exponent)}`;
}

const RECORD_KEYS = [
  'schema',
  'id',
  'role',
  'kind',
  'engine',
  'model',
  'promptTemplateId',
  'promptTemplateVersion',
  'permissionProfile',
  'workspace',
  'mcpServers',
  'status',
  'startedAt',
  'finishedAt',
  'durationMs',
  'inputTokens',
  'outputTokens',
  'cacheReadTokens',
  'cacheCreationTokens',
  'costUsd',
  'turns',
  'changedFiles',
  'transcript',
  'error',
] as const;

/**
 * The text of a record file as the Kotlin encoder writes it: four-space pretty printing, keys in
 * declaration order, nulls left out, defaults (`schema`, `mcpServers`) included, a final newline.
 */
export function formatAgentJobRecord(record: AgentJobRecord): string {
  const ordered: Record<string, unknown> = {};
  const costPlaceholder = '__acadus_cost__';
  for (const key of RECORD_KEYS) {
    let value: unknown = record[key];
    if (key === 'schema') value ??= AGENT_JOB_RECORD_SCHEMA;
    if (key === 'mcpServers') value ??= [];
    if (value === undefined || value === null) continue;
    ordered[key] = key === 'costUsd' ? costPlaceholder : value;
  }
  let text = JSON.stringify(ordered, null, 4);
  if (record.costUsd !== undefined && record.costUsd !== null) {
    text = text.replace(`"${costPlaceholder}"`, kotlinDouble(record.costUsd));
  }
  return `${text}\n`;
}

/**
 * Write `<dir>/<id>.json` through a temporary file, so a reader never sees half a record. Returns the
 * path. Kotlin: `AgentJobRecord.write`.
 */
export async function writeAgentJobRecord(
  fs: FileSystem,
  dir: string,
  record: AgentJobRecord,
): Promise<string> {
  const target = path.join(dir, `${record.id}.json`);
  await fs.writeFileAtomic(target, formatAgentJobRecord(record));
  return target;
}
