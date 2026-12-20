import { createHash, randomBytes } from 'node:crypto';
import * as nodeFs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { HASH_CHUNK_BYTES } from './hash';
import type {
  DirEntry,
  FileStat,
  FileSystem,
  FileType,
  RemoveOptions,
  WriteOptions,
} from '../contracts';

/** The parts of `node:fs/promises` that {@link NodeFileSystem} uses. Tests replace some to inject faults. */
export type FsOps = Pick<
  typeof nodeFs,
  | 'readFile'
  | 'open'
  | 'writeFile'
  | 'rename'
  | 'rm'
  | 'mkdir'
  | 'stat'
  | 'lstat'
  | 'readdir'
  | 'cp'
  | 'realpath'
  | 'mkdtemp'
>;

export interface NodeFileSystemOptions {
  ops?: Partial<FsOps>;
  /** Directory for {@link NodeFileSystem.makeTempDir}. Default `os.tmpdir()`. */
  tempDir?: string;
}

function typeOf(stats: {
  isFile(): boolean;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
}): FileType {
  if (stats.isSymbolicLink()) return 'symlink';
  if (stats.isFile()) return 'file';
  if (stats.isDirectory()) return 'directory';
  return 'other';
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

const RENAME_RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);

/** {@link FileSystem} over `node:fs/promises`. */
export class NodeFileSystem implements FileSystem {
  private readonly ops: FsOps;
  private readonly tempDir: string;

  constructor(options: NodeFileSystemOptions = {}) {
    this.ops = { ...nodeFs, ...options.ops };
    this.tempDir = options.tempDir ?? os.tmpdir();
  }

  async readFile(filePath: string): Promise<Uint8Array> {
    return await this.ops.readFile(filePath);
  }

  async hashFile(filePath: string): Promise<string> {
    const handle = await this.ops.open(filePath, 'r');
    try {
      if ((await handle.stat()).isDirectory()) {
        throw Object.assign(
          new Error(`EISDIR: illegal operation on a directory, read '${filePath}'`),
          {
            code: 'EISDIR',
          },
        );
      }
      const digest = createHash('sha256');
      const buffer = Buffer.allocUnsafe(HASH_CHUNK_BYTES);
      for (;;) {
        // Each read is asynchronous, so the event loop runs between chunks.
        const { bytesRead } = await handle.read(buffer, 0, HASH_CHUNK_BYTES, null);
        if (bytesRead === 0) break;
        digest.update(buffer.subarray(0, bytesRead));
      }
      return `sha256:${digest.digest('hex')}`;
    } finally {
      await handle.close();
    }
  }

  async readText(filePath: string): Promise<string> {
    return await this.ops.readFile(filePath, { encoding: 'utf8' });
  }

  async writeFile(
    filePath: string,
    data: string | Uint8Array,
    options: WriteOptions = {},
  ): Promise<void> {
    if (options.createParents ?? true) {
      await this.ops.mkdir(path.dirname(filePath), { recursive: true });
    }
    await this.ops.writeFile(filePath, data);
  }

  async createExclusive(filePath: string, data: string | Uint8Array): Promise<void> {
    await this.ops.mkdir(path.dirname(filePath), { recursive: true });
    // `wx` fails with EEXIST when the path exists, which is the atomic claim.
    await this.ops.writeFile(filePath, data, { flag: 'wx' });
  }

  async writeFileAtomic(
    filePath: string,
    data: string | Uint8Array,
    options: WriteOptions = {},
  ): Promise<void> {
    const dir = path.dirname(filePath);
    if (options.createParents ?? true) await this.ops.mkdir(dir, { recursive: true });
    const temp = path.join(
      dir,
      `.${path.basename(filePath)}.${randomBytes(6).toString('hex')}.tmp`,
    );
    try {
      await this.ops.writeFile(temp, data);
      await this.renameWithRetry(temp, filePath);
    } catch (error) {
      await this.ops.rm(temp, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  /** Windows can refuse a rename over a file another process just closed; retry briefly. */
  private async renameWithRetry(from: string, to: string): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      try {
        await this.ops.rename(from, to);
        return;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code ?? '';
        if (attempt >= 4 || !RENAME_RETRY_CODES.has(code) || process.platform !== 'win32')
          throw error;
        await new Promise((resolve) => setTimeout(resolve, 20 * (attempt + 1)));
      }
    }
  }

  async stat(filePath: string): Promise<FileStat | undefined> {
    try {
      const s = await this.ops.stat(filePath);
      return { type: typeOf(s), size: s.size, mtimeMs: s.mtimeMs };
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
  }

  async lstat(filePath: string): Promise<FileStat | undefined> {
    try {
      const s = await this.ops.lstat(filePath);
      return { type: typeOf(s), size: s.size, mtimeMs: s.mtimeMs };
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
  }

  async readDir(dirPath: string): Promise<DirEntry[]> {
    const entries = await this.ops.readdir(dirPath, { withFileTypes: true });
    return entries.map((entry) => ({ name: entry.name, type: typeOf(entry) }));
  }

  async mkdir(dirPath: string, options: { recursive?: boolean } = {}): Promise<void> {
    await this.ops.mkdir(dirPath, { recursive: options.recursive ?? true });
  }

  async remove(target: string, options: RemoveOptions = {}): Promise<void> {
    await this.ops.rm(target, {
      recursive: options.recursive ?? false,
      force: options.force ?? false,
      maxRetries: process.platform === 'win32' ? 5 : 0,
      retryDelay: 50,
    });
  }

  async rename(from: string, to: string): Promise<void> {
    await this.renameWithRetry(from, to);
  }

  async copy(from: string, to: string, options: { recursive?: boolean } = {}): Promise<void> {
    await this.ops.cp(from, to, {
      recursive: options.recursive ?? false,
      verbatimSymlinks: true,
      force: true,
    });
  }

  async realpath(filePath: string): Promise<string> {
    return await this.ops.realpath(filePath);
  }

  async makeTempDir(prefix: string): Promise<string> {
    return await this.ops.mkdtemp(path.join(this.tempDir, prefix));
  }
}
