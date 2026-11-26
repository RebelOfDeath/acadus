import path from 'node:path';
import { type AcadusWorkspace, type Disposable, type DirEntry, serviceKey } from '../contracts';
import { isTexPath } from './paths';

/** Folder names that no walk for manuscript or project files enters. Kotlin: `TexFiles.SKIPPED_FOLDERS`. */
const SKIPPED_FOLDERS: ReadonlySet<string> = new Set([
  'node_modules',
  '__pycache__',
  'site-packages',
]);

/** More changed paths than this in one event invalidate the list without looking at each. */
const MAX_PATHS_TO_CHECK = 500;

/**
 * Decides whether a path (project-relative, with `/`) is left out of the walk. The extension supplies one
 * built from `files.exclude` and `search.exclude`, the counterpart of the IDE's excluded folders.
 */
export type TexExclusion = (relativePath: string, isDirectory: boolean) => boolean;

/**
 * Whether a walk for manuscript or project files enters a directory: not hidden, not `node_modules`,
 * `__pycache__` or `site-packages`, and not a virtualenv (a folder with a `pyvenv.cfg`).
 * Kotlin: `TexFiles.shouldEnter`.
 */
export function shouldEnterDirectory(name: string, childNames: Iterable<string>): boolean {
  if (name.startsWith('.')) return false;
  if (SKIPPED_FOLDERS.has(name)) return false;
  for (const child of childNames) if (child === 'pyvenv.cfg') return false;
  return true;
}

interface Snapshot {
  readonly stamp: number;
  readonly files: readonly string[];
  readonly fileSet: ReadonlySet<string>;
  readonly dirs: ReadonlySet<string>;
}

function compareNames(a: DirEntry, b: DirEntry): number {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

/**
 * The project's `.tex` files in walk order, found once and kept until a `.tex` file or a folder is
 * created, deleted, moved or renamed. Content changes never invalidate the list. Root detection, binding
 * parsing, SyncTeX and the PDF preview all ask for this list, so the project is not walked again on every
 * compile, caret move or graph rebuild. Kotlin: `TexFiles`.
 *
 * Walk order: depth first, children sorted by name (the IDE's virtual file system gave a similar order).
 * Paths are absolute and native. File changes arrive as `filesChanged` events, which carry paths and no
 * kind; each path is checked against the last walk to see whether a file or folder appeared or went.
 */
export class TexFiles implements Disposable {
  private stamp = 0;
  private snapshot: Snapshot | undefined;
  private walking: Promise<Snapshot> | undefined;
  private exclusion: TexExclusion | undefined;
  private readonly subscription: Disposable;
  /** Directory walks started, for tests that check a content change does not walk again. */
  walkCount = 0;

  constructor(private readonly workspace: AcadusWorkspace) {
    this.subscription = workspace.platform.events.on('filesChanged', ({ paths }) => {
      void this.onFilesChanged(paths).catch((error: unknown) => {
        workspace.platform.log.warn(
          `TexFiles could not check changed paths: ${error instanceof Error ? error.message : String(error)}`,
        );
        this.invalidate();
      });
    });
  }

  /** Changes whenever the list of `.tex` files may have changed; a key for caches built on it. */
  structureStamp(): number {
    return this.stamp;
  }

  /** Every `.tex` file under the project root outside the folders the walk skips. */
  async all(): Promise<string[]> {
    const current = this.snapshot;
    if (current && current.stamp === this.stamp) return [...current.files];
    const started = this.stamp;
    this.walking ??= this.walk(started).finally(() => {
      this.walking = undefined;
    });
    const result = await this.walking;
    // A walk that began before an invalidation is returned to its callers but not kept as current.
    if (result.stamp === this.stamp) this.snapshot = result;
    return [...result.files];
  }

  /** Forget the list; the next `all()` walks again. */
  invalidate(): void {
    this.stamp++;
  }

  /** Set or clear the predicate that leaves paths out of the walk, and forget the list. */
  setExclusion(exclusion: TexExclusion | undefined): void {
    this.exclusion = exclusion;
    this.invalidate();
  }

  dispose(): void {
    this.subscription.dispose();
  }

  private async walk(stamp: number): Promise<Snapshot> {
    this.walkCount++;
    const root = this.workspace.root;
    const files: string[] = [];
    const dirs = new Set<string>();
    const visit = async (dir: string, isRoot: boolean): Promise<void> => {
      let entries: DirEntry[];
      try {
        entries = await this.workspace.platform.fs.readDir(dir);
      } catch {
        return;
      }
      if (
        !isRoot &&
        !shouldEnterDirectory(
          path.basename(dir),
          entries.map((e) => e.name),
        )
      )
        return;
      dirs.add(dir);
      entries.sort(compareNames);
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue;
        const absolute = path.join(dir, entry.name);
        const relative = this.workspace.relativeOf(absolute) ?? entry.name;
        if (entry.type === 'directory') {
          if (SKIPPED_FOLDERS.has(entry.name)) continue;
          if (this.exclusion?.(relative, true)) continue;
          await visit(absolute, false);
        } else if (entry.type === 'file' || entry.type === 'symlink') {
          if (!isTexPath(entry.name)) continue;
          if (this.exclusion?.(relative, false)) continue;
          if (entry.type === 'symlink') {
            const target = await this.workspace.platform.fs.stat(absolute);
            if (target?.type !== 'file') continue;
          }
          files.push(absolute);
        }
      }
    };
    await visit(root, true);
    return { stamp, files, fileSet: new Set(files), dirs };
  }

  private async onFilesChanged(paths: readonly string[]): Promise<void> {
    const snapshot = this.snapshot;
    if (!snapshot || snapshot.stamp !== this.stamp) return;
    if (paths.length > MAX_PATHS_TO_CHECK) {
      this.invalidate();
      return;
    }
    for (const relative of paths) {
      if (await this.changesStructure(snapshot, relative)) {
        this.invalidate();
        return;
      }
    }
  }

  private async changesStructure(snapshot: Snapshot, relative: string): Promise<boolean> {
    const segments = relative.split('/');
    if (segments.some((s) => s.startsWith('.') || SKIPPED_FOLDERS.has(s))) return false;
    const absolute = this.workspace.resolve(relative);
    const stat = await this.workspace.platform.fs.stat(absolute).catch(() => undefined);
    if (isTexPath(relative)) {
      const known = snapshot.fileSet.has(absolute);
      const exists = stat?.type === 'file';
      return known !== exists;
    }
    const knownDir = snapshot.dirs.has(absolute);
    if (stat?.type === 'directory') {
      // A new folder counts when it appears inside a folder the walk entered.
      return !knownDir && snapshot.dirs.has(path.dirname(absolute));
    }
    return knownDir;
  }
}

export const TexFilesKey = serviceKey<TexFiles>('acadus.latex.texFiles');
