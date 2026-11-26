import path from 'node:path';
import type { FileSystem } from '../contracts/fs';

/** A log file a record names, read from `.acadus/runs/`. */
export interface RunLog {
  readonly file: string;
  readonly text: string;
}

/**
 * Reads a log file a run summary names, from `.acadus/runs/` of `root`, or `undefined` when there is none. A name with a
 * path separator is ignored, so a summary cannot point outside the folder. Kotlin: `readRunLog` in `RunWatcher.kt`.
 */
export async function readRunLog(
  fs: Pick<FileSystem, 'readText' | 'stat'>,
  root: string,
  name: string | null | undefined,
): Promise<RunLog | undefined> {
  if (name === null || name === undefined || name.trim() === '') return undefined;
  if (name.includes('/') || name.includes('\\')) return undefined;
  const file = path.join(root, '.acadus', 'runs', name);
  const stat = await fs.stat(file);
  if (stat?.type !== 'file') return undefined;
  try {
    return { file, text: await fs.readText(file) };
  } catch {
    return undefined;
  }
}

/** The last non-blank line of `text`, trimmed and cut to 120 characters: the progress detail of a running job. */
export function lastLogLine(text: string): string | undefined {
  const lines = text.split(/\r\n|\n|\r/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = (lines[i] ?? '').trim();
    if (line.length > 0) return line.slice(0, 120);
  }
  return undefined;
}
