import os from 'node:os';
import path from 'node:path';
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
