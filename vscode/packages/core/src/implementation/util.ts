import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Clock } from '../contracts/clock';
import type { FileSystem } from '../contracts/fs';

/** `Instant.now().truncatedTo(SECONDS).toString()`: UTC, whole seconds, a trailing `Z`. */
export function isoSeconds(clock: Clock): string {
  return new Date(clock.now()).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** The name of the person at the keyboard, the way Java's `user.name` gives it; `undefined` when the system does not say. */
export function osUserName(): string | undefined {
  try {
    const name = os.userInfo().username;
    if (name.length > 0) return name;
  } catch {
    // Some systems have no passwd entry for the user.
  }
  return process.env['USER'] ?? process.env['USERNAME'];
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/**
 * A file-name-safe job id: the role, the local time, and six random characters. Kotlin: `AgentJob.newJobId`.
 * The record of an implementation names the job before it runs, so the flow makes the id itself.
 */
export function newJobId(role: string, clock: Clock): string {
  const d = new Date(clock.now());
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `${role}-${stamp}-${randomUUID().slice(0, 6)}`;
}

/** The path with symbolic links resolved as far as it exists; the rest is appended as written. Never rejects. */
export async function canonicalPath(fs: FileSystem, target: string): Promise<string> {
  const resolved = path.resolve(target);
  const missing: string[] = [];
  let current = resolved;
  for (;;) {
    try {
      const real = await fs.realpath(current);
      return missing.length === 0 ? real : path.join(real, ...missing.reverse());
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return resolved;
      missing.push(path.basename(current));
      current = parent;
    }
  }
}

/** Whether `child` is `parent` or lies below it, compared by path segments. */
export function isInside(child: string, parent: string): boolean {
  const relative = path.relative(parent, child);
  if (relative === '') return true;
  const leavesParent = relative === '..' || relative.startsWith(`..${path.sep}`);
  return !leavesParent && !path.isAbsolute(relative);
}
