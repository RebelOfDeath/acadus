import type { RunRecord } from '@acadus/core';

/**
 * The log file of a run to open: its stderr file, else its stdout file, by the name the record holds in
 * `.acadus/runs/`. A name with a separator or `..` is refused, so a record cannot point outside the folder.
 */
export function logFileOf(
  record: Pick<RunRecord, 'stdout_file' | 'stderr_file'>,
): string | undefined {
  for (const name of [record.stderr_file, record.stdout_file]) {
    if (typeof name === 'string' && name !== '' && !/[\\/]/.test(name) && !name.includes('..')) {
      return name;
    }
  }
  return undefined;
}

/** The run an argument names: a string id or an object (a view item) with `runId`. */
export function runIdOf(argument: unknown): string | undefined {
  if (typeof argument === 'string' && argument !== '') return argument;
  if (typeof argument === 'object' && argument !== null) {
    const id = (argument as { runId?: unknown }).runId;
    if (typeof id === 'string' && id !== '') return id;
  }
  return undefined;
}
