import path from 'node:path';
import type { FileSystem } from '../contracts';
import { sha256Hex } from '../node/hash';

/** What changed between two directory snapshots. Kotlin: `DirDiffUtil.Change`. */
export type DirChange =
  | { kind: 'added'; path: string }
  | { kind: 'removed'; path: string }
  | { kind: 'modified'; path: string };

export type DirSnapshot = ReadonlyMap<string, string>;

/**
 * Every regular file under `dir` as a map from its path relative to `dir` (with `/`) to the SHA-256 hex
 * of its bytes, sorted by path. Folders named in `exclude` are not entered. A symbolic link to a file counts
 * as that file; a link to a folder is not followed. A missing `dir` gives an empty snapshot.
 * Kotlin: `DirDiffUtil.snapshot`.
 */
export async function snapshotDir(
  fs: FileSystem,
  dir: string,
  exclude: ReadonlySet<string> = new Set(['.git']),
): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  if ((await fs.stat(dir))?.type !== 'directory') return files;
  const paths: string[] = [];
  const visit = async (current: string, relative: string): Promise<void> => {
    let entries;
    try {
      entries = await fs.readDir(current);
    } catch {
      return;
    }
    for (const entry of entries) {
      const rel = relative === '' ? entry.name : `${relative}/${entry.name}`;
      const full = path.join(current, entry.name);
      let type = entry.type;
      // A link to a file counts as that file; a link to a folder is not entered (no loops).
      if (type === 'symlink') type = (await fs.stat(full))?.type === 'file' ? 'file' : 'other';
      if (type === 'directory') {
        if (!exclude.has(entry.name)) await visit(full, rel);
      } else if (type === 'file') {
        paths.push(rel);
      }
    }
  };
  await visit(dir, '');
  paths.sort();
  for (const rel of paths) {
    try {
      files.set(rel, sha256Hex(await fs.readFile(path.join(dir, ...rel.split('/')))));
    } catch {
      // A file that vanished between the walk and the read is not part of the snapshot.
    }
  }
  return files;
}

/** The changes from `before` to `after`, sorted by path. Kotlin: `DirDiffUtil.diff`. */
export function diffSnapshots(before: DirSnapshot, after: DirSnapshot): DirChange[] {
  const changes: DirChange[] = [];
  for (const file of new Set([...before.keys(), ...after.keys()])) {
    const b = before.get(file);
    const a = after.get(file);
    if (b === a) continue;
    if (b === undefined) changes.push({ kind: 'added', path: file });
    else if (a === undefined) changes.push({ kind: 'removed', path: file });
    else changes.push({ kind: 'modified', path: file });
  }
  return changes.sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0));
}
