import { createHash } from 'node:crypto';
import path from 'node:path';
import type { CancellationToken } from '../contracts/cancellation';
import type { FileSystem } from '../contracts/fs';
import type { ProcessRunner } from '../contracts/process';
import { processSucceeded } from '../contracts/process';
import { serviceKey } from '../contracts/workspace';
import { sha256Hash } from '../node/hash';
import { isNormalizedCommit } from './commit';

/**
 * What `inspect` found. `inGit` is false outside any work tree; `commit` is `null` before the first commit; `root` is the
 * repository's top-level folder; `dirty` is true when a tracked file has changes, or when one of the producer's own files is
 * untracked, ignored, or changed. `patchHash` is set when the tree is dirty and the patch could be computed.
 * Kotlin: `GitHead.State`.
 */
export interface GitState {
  readonly inGit: boolean;
  readonly commit: string | null;
  readonly dirty: boolean;
  readonly root: string | null;
  readonly patchHash: string | null;
}

/** Kotlin: `GitHead.NOT_IN_GIT`. */
export const NOT_IN_GIT: GitState = Object.freeze({
  inGit: false,
  commit: null,
  dirty: false,
  root: null,
  patchHash: null,
});

export interface InspectOptions {
  /**
   * The producer's script and inputs (globs allowed), and the arguments that name existing files, as paths relative to
   * `ownBase` or absolute.
   */
  ownFiles?: readonly string[];
  /** Base of relative `ownFiles`. Default: the anchor. */
  ownBase?: string;
  token?: CancellationToken;
}

/**
 * Reads the state of the git repository around a path with the `git` command. A run record takes its commit and dirty flag
 * from here and not from the editor's source control view, which lags behind files a script has just written.
 * Kotlin: `adapters/GitHead.kt`.
 */
export interface GitHead {
  /** The repository's top-level folder containing `file` (a file or a folder, which may not exist), or `null`. */
  repositoryRoot(file: string, token?: CancellationToken): Promise<string | null>;
  /**
   * The state of the repository that contains `anchor` (the producer's script). A change to tracked files anywhere in the
   * repository makes the tree dirty, and so does an own file that git does not track, ignores, or sees changed: the run then
   * used code that no commit holds, and the state carries the hash of that code.
   */
  inspect(anchor: string, options?: InspectOptions): Promise<GitState>;
  /** The full object id of `HEAD` in the repository at `root`, `null` before the first commit or when git cannot say. */
  head(root: string, token?: CancellationToken): Promise<string | null>;
  /** True when `git status --porcelain=v1 --untracked-files=no` lists a change in the repository at `root`. */
  hasTrackedChanges(root: string, token?: CancellationToken): Promise<boolean>;
  /** True when commit `ancestor` is `descendant` or one of its ancestors (`git merge-base --is-ancestor`); false for anything else, including an unknown commit or no git. */
  isAncestor(dir: string, ancestor: string, descendant: string): Promise<boolean>;
}
export const GitHeadKey = serviceKey<GitHead>('acadus.gitHead');

const GIT_TIMEOUT_MS = 15_000;

/** The process and file system a {@link GitHead} works through. */
export interface GitHeadDeps {
  readonly process: ProcessRunner;
  readonly fs: FileSystem;
}

/** The path with symbolic links resolved as far as it exists, like `File.getCanonicalFile`. */
async function canonicalPath(fs: FileSystem, p: string): Promise<string> {
  const absolute = path.resolve(p);
  try {
    return await fs.realpath(absolute);
  } catch {
    const parent = path.dirname(absolute);
    if (parent === absolute) return absolute;
    return path.join(await canonicalPath(fs, parent), path.basename(absolute));
  }
}

export class GitHeadImpl implements GitHead {
  private readonly ancestorCache = new Map<string, boolean>();

  constructor(private readonly deps: GitHeadDeps) {}

  /**
   * Standard output of a successful `git` call, else `null` (not a repository, no git, a timeout). Every call is
   * `--no-optional-locks`, since an editor may be running git on the same repository. Standard error is not looked at.
   */
  private async git(
    dir: string,
    args: readonly string[],
    token?: CancellationToken,
  ): Promise<string | null> {
    const result = await this.deps.process.run({
      argv: ['git', '--no-optional-locks', ...args],
      cwd: dir,
      timeoutMs: GIT_TIMEOUT_MS,
      ...(token === undefined ? {} : { token }),
    });
    return processSucceeded(result) ? result.stdout : null;
  }

  async repositoryRoot(file: string, token?: CancellationToken): Promise<string | null> {
    let dir = path.resolve(file);
    for (;;) {
      const stat = await this.deps.fs.stat(dir);
      if (stat?.type === 'directory') break;
      const parent = path.dirname(dir);
      if (parent === dir) return null;
      dir = parent;
    }
    const top = (await this.git(dir, ['rev-parse', '--show-toplevel'], token))?.trim();
    if (top === undefined || top.length === 0) return null;
    return canonicalPath(this.deps.fs, top);
  }

  async head(root: string, token?: CancellationToken): Promise<string | null> {
    return isNormalizedCommit(await this.git(root, ['rev-parse', 'HEAD'], token));
  }

  async hasTrackedChanges(root: string, token?: CancellationToken): Promise<boolean> {
    return hasLines(
      await this.git(root, ['status', '--porcelain=v1', '--untracked-files=no'], token),
    );
  }

  async inspect(anchor: string, options: InspectOptions = {}): Promise<GitState> {
    const token = options.token;
    const root = await this.repositoryRoot(anchor, token);
    if (root === null) return NOT_IN_GIT;
    const commit = await this.head(root, token);
    let dirty = await this.hasTrackedChanges(root, token);
    const base = options.ownBase ?? anchor;
    const specs = new Set<string>();
    for (const own of options.ownFiles ?? []) {
      const spec = await this.pathspec(own, base, root);
      if (spec !== null) specs.add(spec);
    }
    const sortedSpecs = [...specs].sort();
    let untracked: string[] = [];
    if (sortedSpecs.length > 0) {
      const status = await this.git(
        root,
        [
          'status',
          '--porcelain=v1',
          '-z',
          '--untracked-files=all',
          '--ignored',
          '--',
          ...sortedSpecs,
        ],
        token,
      );
      if (status !== null && status.length > 0) {
        dirty = true;
        untracked = await this.untrackedPaths(root, status);
      }
    }
    const patch = dirty ? await this.patchHash(root, commit !== null, untracked, token) : null;
    return { inGit: true, commit, dirty, root, patchHash: patch };
  }

  /**
   * The hash of what a dirty run used that no commit holds: SHA-256 over the standard output of `git diff --binary
   * --full-index HEAD` (the staged and unstaged changes of tracked files; empty before the first commit, when `hasHead` is
   * false), then for each of `untracked` (paths relative to `root`, sorted by UTF-16 code units) that is a regular file: NUL,
   * `untracked:`, the path in UTF-8, NUL, and the file's `sha256:` hash. `null` when git could not produce the diff. Binary
   * diffs depend on git's zlib output, so a hash that includes one may differ between git builds.
   */
  async patchHash(
    root: string,
    hasHead: boolean,
    untracked: readonly string[],
    token?: CancellationToken,
  ): Promise<string | null> {
    const digest = createHash('sha256');
    if (hasHead) {
      const diff = await this.diffBytes(root, token);
      if (diff === null) return null;
      digest.update(diff);
    }
    for (const rel of untracked) {
      const file = path.join(root, ...rel.split('/'));
      const stat = await this.deps.fs.stat(file);
      if (stat?.type !== 'file') continue;
      let bytes: Uint8Array;
      try {
        bytes = await this.deps.fs.readFile(file);
      } catch {
        continue;
      }
      digest.update('\u0000untracked:', 'utf8');
      digest.update(rel, 'utf8');
      digest.update(Buffer.from([0]));
      digest.update(sha256Hash(bytes), 'ascii');
    }
    return `sha256:${digest.digest('hex')}`;
  }

  /**
   * The bytes of `git diff` against `HEAD`. The process runner decodes output as text, which would change non-UTF-8 bytes of
   * a diff, so git writes to a file (`--output`) and the bytes are read from there.
   */
  private async diffBytes(root: string, token?: CancellationToken): Promise<Uint8Array | null> {
    const fs = this.deps.fs;
    const dir = await fs.makeTempDir('acadus-git-');
    try {
      const out = path.join(dir, 'diff.out');
      const result = await this.deps.process.run({
        argv: [
          'git',
          '--no-optional-locks',
          '-c',
          'core.quotepath=false',
          '-c',
          'diff.noprefix=false',
          '-c',
          'diff.mnemonicPrefix=false',
          '-c',
          'diff.renames=false',
          'diff',
          '--binary',
          '--full-index',
          '--no-ext-diff',
          '--no-textconv',
          '--no-color',
          '--no-renames',
          `--output=${out}`,
          'HEAD',
          '--',
        ],
        cwd: root,
        timeoutMs: GIT_TIMEOUT_MS,
        ...(token === undefined ? {} : { token }),
      });
      if (!processSucceeded(result)) return null;
      try {
        return await fs.readFile(out);
      } catch (error) {
        // git writes no file when there is nothing to write on some versions; that is an empty diff.
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Uint8Array();
        throw error;
      }
    } finally {
      await fs.remove(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /**
   * The untracked (`??`) and ignored (`!!`) entries of `git status --porcelain=v1 -z` output, as root-relative paths sorted
   * by UTF-16 code units. A folder git reports as a whole is expanded to the files in it.
   */
  private async untrackedPaths(root: string, status: string): Promise<string[]> {
    const entries = status.split('\u0000');
    const files = new Set<string>();
    let i = 0;
    while (i < entries.length) {
      const entry = entries[i++] ?? '';
      if (entry.length < 4) continue;
      const code = entry.slice(0, 2);
      const entryPath = entry.slice(3);
      if (code.startsWith('R') || code.startsWith('C')) i++; // the original path follows
      if (code !== '??' && code !== '!!') continue;
      if (entryPath.endsWith('/'))
        await this.allFiles(path.join(root, ...entryPath.split('/')), entryPath, files);
      else files.add(entryPath);
    }
    return [...files].sort();
  }

  private async allFiles(dir: string, prefix: string, into: Set<string>): Promise<void> {
    let entries;
    try {
      entries = await this.deps.fs.readDir(dir);
    } catch {
      return;
    }
    for (const child of entries) {
      const rel = prefix + child.name;
      const full = path.join(dir, child.name);
      if (child.type === 'directory') await this.allFiles(full, `${rel}/`, into);
      else if (child.type === 'symlink') {
        // A link to a folder is not entered; a link to a file or a dangling link counts as a file.
        const target = await this.deps.fs.stat(full);
        if (target?.type !== 'directory') into.add(rel);
      } else into.add(rel);
    }
  }

  /** `own` as a pathspec relative to the repository `root`, or `null` when it lies outside it. */
  private async pathspec(own: string, base: string, root: string): Promise<string | null> {
    const isGlob = /[*?[]/.test(own);
    const file = await canonicalPath(
      this.deps.fs,
      path.isAbsolute(own) ? own : path.join(base, own),
    );
    const relative = path.relative(await canonicalPath(this.deps.fs, root), file);
    if (path.isAbsolute(relative)) return null;
    const text = relative.replace(/\\/g, '/');
    if (text.startsWith('..')) return null;
    return isGlob ? `:(glob)${text}` : `:(literal)${text}`;
  }

  async isAncestor(dir: string, ancestor: string, descendant: string): Promise<boolean> {
    if (ancestor === descendant) return true;
    const key = `${await canonicalPath(this.deps.fs, dir)}:${ancestor}:${descendant}`;
    const cached = this.ancestorCache.get(key);
    if (cached !== undefined) return cached;
    const result =
      (await this.git(dir, ['merge-base', '--is-ancestor', ancestor, descendant])) !== null;
    this.ancestorCache.set(key, result);
    return result;
  }
}

function hasLines(output: string | null): boolean {
  return output !== null && /\S/.test(output);
}
