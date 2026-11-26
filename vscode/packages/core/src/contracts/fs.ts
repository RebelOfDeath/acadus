/** What a path names. Symbolic links are reported as `symlink` by `lstat` and `readDir`, followed by `stat`. */
export type FileType = 'file' | 'directory' | 'symlink' | 'other';

export interface FileStat {
  readonly type: FileType;
  /** Size in bytes. */
  readonly size: number;
  /** Modification time in milliseconds since the epoch. */
  readonly mtimeMs: number;
}

export interface DirEntry {
  readonly name: string;
  /** `symlink` for a link, whatever it points to. Call `stat` to follow it. */
  readonly type: FileType;
}

export interface WriteOptions {
  /** Create missing parent folders. Default true. */
  createParents?: boolean;
}

export interface RemoveOptions {
  /** Remove folders and their content. Default false. */
  recursive?: boolean;
  /** Do not fail when the path does not exist. Default false. */
  force?: boolean;
}

/** An error from a file operation. `code` is the Node error code (`ENOENT`, `EACCES`, `EISDIR`, ...). */
export interface FileSystemError extends Error {
  readonly code?: string;
}

/**
 * Asynchronous file access for core, in place of IntelliJ's `VirtualFile` and `LocalFileSystem`. Paths
 * are absolute and native (`C:\proj\a.txt` on Windows). There are no synchronous methods on purpose:
 * synchronous file system calls are not allowed in the extension.
 *
 * Changes made through this interface are not reported back as events. File changes (from any source)
 * reach core as `filesChanged` events on the event bus, which the extension raises from its watchers.
 */
export interface FileSystem {
  /** The bytes of a file. Rejects with `ENOENT` when it does not exist. */
  readFile(path: string): Promise<Uint8Array>;
  /**
   * `sha256:<hex>` of the bytes of the file, read in chunks of 64 KiB so that a large file is hashed without one long
   * block of the thread (the event loop runs between chunks) and without holding the file in memory. Rejects with
   * `ENOENT` when it does not exist and `EISDIR` for a folder. Symbolic links are followed.
   */
  hashFile(path: string): Promise<string>;
  /** A file as UTF-8 text, unchanged: no BOM stripping, no line-ending conversion. */
  readText(path: string): Promise<string>;
  /**
   * Replace the file's content in place (not atomic: a reader can see a partial file). For files that
   * other tools read at any time, use {@link writeFileAtomic}.
   */
  writeFile(path: string, data: string | Uint8Array, options?: WriteOptions): Promise<void>;
  /**
   * Create `path` with `data` only when nothing exists there; the check and the creation are one atomic step, so of
   * several callers (even in other processes) exactly one succeeds. Rejects with `EEXIST` when the path exists
   * (a file, a folder, or a link). Missing parent folders are created. Used to claim a run id with an empty file.
   */
  createExclusive(path: string, data: string | Uint8Array): Promise<void>;
  /**
   * Write to a temporary file in the same folder and rename it over `path`, so a reader sees the old
   * content or the new one and a failure leaves no partial file and no temporary file. The temporary
   * file is named `.<name>.<random>.tmp`; file watchers should ignore names of that form.
   */
  writeFileAtomic(path: string, data: string | Uint8Array, options?: WriteOptions): Promise<void>;
  /** Follows symbolic links. `undefined` when the path does not exist (or a link dangles). */
  stat(path: string): Promise<FileStat | undefined>;
  /** Does not follow symbolic links. `undefined` when the path does not exist. */
  lstat(path: string): Promise<FileStat | undefined>;
  /** Names and types of a folder's children, in no guaranteed order. Rejects when it is not a folder. */
  readDir(path: string): Promise<DirEntry[]>;
  /** Create a folder. With `recursive` (the default) missing parents are created and an existing folder is fine. */
  mkdir(path: string, options?: { recursive?: boolean }): Promise<void>;
  remove(path: string, options?: RemoveOptions): Promise<void>;
  /** Move or rename. Replaces an existing file at `to`. */
  rename(from: string, to: string): Promise<void>;
  /** Copy a file, or a folder with `recursive`. Symbolic links are copied as links. */
  copy(from: string, to: string, options?: { recursive?: boolean }): Promise<void>;
  /** The path with symbolic links resolved. Rejects when it does not exist. */
  realpath(path: string): Promise<string>;
  /** Create an empty uniquely named folder under the temporary directory and return its path. */
  makeTempDir(prefix: string): Promise<string>;
}

/**
 * The files of a project as the inputs hash reads them, with paths relative to the project root and `/`
 * as the separator. Kotlin: `engine/runformat/ProjectTree.kt`. `DiskTree` (in `node/`) defines the rules
 * of fingerprint version 2.
 */
export interface ProjectTree {
  /** `sha256:<hex>` of the bytes of the regular file at `rel`; `null` for a folder or a path that does not exist. */
  fileHash(rel: string): Promise<string | null>;
  /** Whether `rel` names a file or a folder. */
  exists(rel: string): Promise<boolean>;
  /** Every regular file under the root, without the names of {@link isIgnoredFileName}. Does not enter symbolic links to folders. */
  walk(): AsyncIterable<string>;
}

const IGNORED_NAMES: ReadonlySet<string> = new Set([
  '.git',
  '.hg',
  '.svn',
  'CVS',
  '_svn',
  '__pycache__',
  '.DS_Store',
  'vssver.scc',
  'vssver2.scc',
]);
const IGNORED_SUFFIXES: readonly string[] = ['.pyc', '.pyo', '.rbc', '.yarb', '~'];

/**
 * The fixed ignore list of a project walk (the IDE's default list, written out so it does not depend on
 * a setting). Kotlin: `FileNames.ignored`.
 */
export function isIgnoredFileName(name: string): boolean {
  return IGNORED_NAMES.has(name) || IGNORED_SUFFIXES.some((suffix) => name.endsWith(suffix));
}
