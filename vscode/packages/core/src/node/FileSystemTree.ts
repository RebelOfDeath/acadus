import path from 'node:path';
import { type FileSystem, isIgnoredFileName, type ProjectTree } from '../contracts';
import { sha256Hash } from './hash';
import { NodeFileSystem } from './NodeFileSystem';

/**
 * A file hashed less than this long after its last write is not cached: it could change again within the
 * clock's resolution with the same time and size. Kotlin: `RACY_WINDOW_MS` in `DiskTree`.
 */
const RACY_WINDOW_MS = 2000;

/**
 * {@link ProjectTree} over any {@link FileSystem}. The walk does not enter symbolic links to folders.
 * `cache` keeps file hashes by path, modification time and size, so a staleness pass over a project does
 * not read every input again. Pass the same cache to several trees to share it.
 *
 * Kotlin: `DiskTree` in `engine/runformat/ProjectTree.kt`.
 */
export class FileSystemTree implements ProjectTree {
  constructor(
    private readonly fs: FileSystem,
    private readonly root: string,
    private readonly cache: Map<string, string> = new Map(),
    private readonly now: () => number = Date.now,
  ) {}

  private absolute(rel: string): string {
    return path.join(this.root, ...rel.split('/'));
  }

  async fileHash(rel: string): Promise<string | null> {
    const file = this.absolute(rel);
    const stat = await this.fs.stat(file);
    if (stat?.type !== 'file') return null;
    const key = `${file}\0${stat.mtimeMs}\0${stat.size}`;
    const cached = this.cache.get(key);
    if (cached !== undefined) return cached;
    let bytes: Uint8Array;
    try {
      bytes = await this.fs.readFile(file);
    } catch (error) {
      // The file vanished between stat and read: it does not exist for the hash's purposes.
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
    const hash = sha256Hash(bytes);
    if (this.now() - stat.mtimeMs > RACY_WINDOW_MS) this.cache.set(key, hash);
    return hash;
  }

  async exists(rel: string): Promise<boolean> {
    return (await this.fs.stat(this.absolute(rel))) !== undefined;
  }

  async *walk(): AsyncGenerator<string> {
    yield* this.visit(this.root, '');
  }

  private async *visit(dir: string, prefix: string): AsyncGenerator<string> {
    let entries;
    try {
      entries = await this.fs.readDir(dir);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EACCES') return;
      throw error;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (isIgnoredFileName(entry.name)) continue;
      const rel = prefix + entry.name;
      const full = path.join(dir, entry.name);
      if (entry.type === 'directory') {
        yield* this.visit(full, `${rel}/`);
      } else if (entry.type === 'file') {
        yield rel;
      } else if (entry.type === 'symlink') {
        // A link to a file counts as a file; a link to a folder is not entered.
        const target = await this.fs.stat(full);
        if (target?.type === 'file') yield rel;
      }
    }
  }
}

/** A {@link ProjectTree} for a project on the local disk. Kotlin: `DiskTree`. */
export function createDiskTree(root: string, cache?: Map<string, string>): ProjectTree {
  return new FileSystemTree(new NodeFileSystem(), root, cache);
}
