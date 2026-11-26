import { type FileSystem, isIgnoredFileName } from '@acadus/core';
import { isRelevantChange } from './ignore';

/** Most entries read from one folder, so a folder with a huge flat listing cannot stall a focus change. */
const MAX_ENTRIES_PER_FOLDER = 5000;

type Snapshot = ReadonlyMap<string, string>;

/**
 * Catches changes made while the window was in the background (a result copied back from a cluster, a
 * network drive that does not notify), parity item XC-38. Before the window loses focus `snapshot` records
 * the modification time and size of the children of a few folders; when focus returns `changesSince`
 * compares and lists the paths that differ, so the caller can raise `filesChanged`.
 *
 * Folders are read shallowly (children only), never the project root recursively.
 */
export class FocusRefresher {
  private snapshotAt: Snapshot | undefined;

  constructor(
    private readonly fs: FileSystem,
    private readonly root: string,
    /** Project-relative folders with `/`; `''` is the root. */
    private readonly folders: () => Promise<readonly string[]> | readonly string[],
    private readonly join: (root: string, relative: string) => string,
  ) {}

  /** Record the current state of the folders. */
  async snapshot(): Promise<void> {
    this.snapshotAt = await this.read();
  }

  /** Project-relative paths that were added, removed or modified since {@link snapshot}; empty when none was taken. */
  async changesSince(): Promise<string[]> {
    const before = this.snapshotAt;
    this.snapshotAt = undefined;
    if (!before) return [];
    const after = await this.read();
    const changed = new Set<string>();
    for (const [path, signature] of after) {
      if (before.get(path) !== signature) changed.add(path);
    }
    for (const path of before.keys()) {
      if (!after.has(path)) changed.add(path);
    }
    return [...changed].filter((path) => isRelevantChange(path)).sort();
  }

  private async read(): Promise<Snapshot> {
    const result = new Map<string, string>();
    const folders = [...new Set(await this.folders())];
    for (const folder of folders) {
      const absolute = folder === '' ? this.root : this.join(this.root, folder);
      let entries;
      try {
        entries = await this.fs.readDir(absolute);
      } catch {
        continue;
      }
      for (const entry of entries.slice(0, MAX_ENTRIES_PER_FOLDER)) {
        if (isIgnoredFileName(entry.name)) continue;
        const relative = folder === '' ? entry.name : `${folder}/${entry.name}`;
        const stat = await this.fs.lstat(this.join(this.root, relative));
        if (!stat) continue;
        // Folders report their own mtime, which changes when children are added or removed.
        result.set(relative, `${stat.type}:${stat.mtimeMs}:${stat.size}`);
      }
    }
    return result;
  }
}
