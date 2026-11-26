import { access, chmod, constants, open } from 'node:fs/promises';
import path from 'node:path';
import type { Environment, FileSystem, ProcessRunner } from '../contracts';
import { sha256Hex } from '../node/hash';

/**
 * Works around TeX Live's universal (x86_64 and arm64) macOS biber failing to start.
 *
 * That biber unpacks its native slice on every run with `/usr/bin/lipo -extract_family`, which the lipo in
 * Xcode 27 rejects, so biber dies before reading any input (see `LIPO_EXPLANATION`). A thin copy made once
 * with `lipo -thin` runs normally. This class makes that copy, checks that it runs, and caches it under
 * `~/Library/Caches/Acadus/biber/<key>/biber`, the same folder the Kotlin plugin uses, so a project
 * compiled in both IDEs shares it. The compile then puts that directory first on latexmk's PATH. latexmk's
 * default `$biber` is the bare command `biber %O %S`, so a project's own `.latexmkrc` that points `$biber`
 * somewhere else still wins.
 *
 * The cache key is biber's resolved path, size and modification time, so a TeX Live update makes a fresh
 * copy. Nothing here runs anywhere but macOS, and nothing runs at all until a compile has failed with the
 * lipo error (or a copy for the current biber already exists). Kotlin: `BiberThinCopy`.
 */

export type ThinCopyOutcome =
  /** `dir` holds a working thin `biber`; put it first on PATH. */
  | { readonly kind: 'ready'; readonly dir: string }
  | { readonly kind: 'unavailable'; readonly reason: string };

const LIPO = '/usr/bin/lipo';
const LIPO_TIMEOUT_MS = 120_000;

/** Mach-O fat header magics (32- and 64-bit, either byte order). */
const FAT_MAGICS: ReadonlySet<number> = new Set([0xcafebabe, 0xbebafeca, 0xcafebabf, 0xbfbafeca]);

/** What the class needs from the machine beyond the seams; tests replace these. */
export interface BiberThinCopyHooks {
  /** The first four bytes of a file, or `undefined` when it cannot be read. Reading the header only avoids loading a 70 MB binary. */
  readHeader(file: string): Promise<Uint8Array | undefined>;
  isExecutable(file: string): Promise<boolean>;
  makeExecutable(file: string): Promise<void>;
}

export const NODE_HOOKS: BiberThinCopyHooks = {
  async readHeader(file) {
    try {
      const handle = await open(file, 'r');
      try {
        const buffer = new Uint8Array(4);
        const { bytesRead } = await handle.read(buffer, 0, 4, 0);
        return bytesRead === 4 ? buffer : undefined;
      } finally {
        await handle.close();
      }
    } catch {
      return undefined;
    }
  },
  async isExecutable(file) {
    try {
      await access(file, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  },
  async makeExecutable(file) {
    await chmod(file, 0o755);
  },
};

export interface BiberThinCopyOptions {
  fs: FileSystem;
  process: ProcessRunner;
  /** The machine; supplies the platform, the architecture and the cache folder. */
  env: Pick<Environment, 'platform' | 'arch' | 'homeDir'>;
  /** Overrides for tests. */
  osName?: string;
  osArch?: string;
  /** Default `<home>/Library/Caches/Acadus/biber`. */
  cacheRoot?: string;
  /** The first executable `biber` on `pathValue`, symbolic links resolved. */
  locateBiber?: (pathValue: string | undefined) => Promise<string | undefined>;
  hooks?: BiberThinCopyHooks;
}

/** One preparation at a time per process, as Kotlin's `synchronized(lock)`. */
let preparing: Promise<unknown> = Promise.resolve();

function firstLine(text: string): string {
  return (
    text
      .split(/\r\n|\r|\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? 'no output'
  );
}

function nativeArch(osArch: string): string | undefined {
  switch (osArch.toLowerCase()) {
    case 'aarch64':
    case 'arm64':
      return 'arm64';
    case 'x86_64':
    case 'amd64':
    case 'x64':
      return 'x86_64';
    default:
      return undefined;
  }
}

export class BiberThinCopy {
  private readonly fs: FileSystem;
  private readonly runner: ProcessRunner;
  private readonly osName: string;
  private readonly osArch: string;
  private readonly cacheRoot: string;
  private readonly hooks: BiberThinCopyHooks;
  private readonly locate: (pathValue: string | undefined) => Promise<string | undefined>;

  constructor(options: BiberThinCopyOptions) {
    this.fs = options.fs;
    this.runner = options.process;
    this.osName =
      options.osName ?? (options.env.platform === 'darwin' ? 'Mac OS X' : options.env.platform);
    this.osArch = options.osArch ?? options.env.arch;
    this.cacheRoot =
      options.cacheRoot ??
      path.posix.join(options.env.homeDir, 'Library', 'Caches', 'Acadus', 'biber');
    this.hooks = options.hooks ?? NODE_HOOKS;
    this.locate = options.locateBiber ?? ((pathValue) => this.findOnPath(pathValue));
  }

  get appliesToPlatform(): boolean {
    return this.osName.toLowerCase().startsWith('mac');
  }

  /** The directory of an already verified thin copy of the biber on `pathValue`, or `undefined`. Starts no process. */
  async existingCopy(pathValue: string | undefined): Promise<string | undefined> {
    if (!this.appliesToPlatform) return undefined;
    const biber = await this.locate(pathValue);
    if (biber === undefined || !(await this.isUniversal(biber))) return undefined;
    const arch = nativeArch(this.osArch);
    if (arch === undefined) return undefined;
    const dir = await this.copyDir(biber, arch);
    return (await this.hooks.isExecutable(path.posix.join(dir, 'biber'))) ? dir : undefined;
  }

  /** Make (or reuse) a thin copy of the biber on `pathValue` and check that it runs. */
  prepare(pathValue: string | undefined): Promise<ThinCopyOutcome> {
    const run = preparing.then(() => this.prepareNow(pathValue));
    preparing = run.catch(() => undefined);
    return run;
  }

  private async prepareNow(pathValue: string | undefined): Promise<ThinCopyOutcome> {
    if (!this.appliesToPlatform) {
      return { kind: 'unavailable', reason: 'the thin-copy workaround only applies on macOS' };
    }
    const biber = await this.locate(pathValue);
    if (biber === undefined) return { kind: 'unavailable', reason: 'biber is not on PATH' };
    if (!(await this.isUniversal(biber))) {
      return { kind: 'unavailable', reason: `${biber} is not a universal binary` };
    }
    const arch = nativeArch(this.osArch);
    if (arch === undefined) {
      return { kind: 'unavailable', reason: `unknown CPU architecture '${this.osArch}'` };
    }
    const dir = await this.copyDir(biber, arch);
    const target = path.posix.join(dir, 'biber');
    if (await this.hooks.isExecutable(target)) return { kind: 'ready', dir };

    const tmp = path.posix.join(dir, `biber.tmp-${process.hrtime.bigint()}`);
    try {
      await this.fs.mkdir(dir, { recursive: true });
    } catch {
      return { kind: 'unavailable', reason: `could not create ${dir}` };
    }
    try {
      const lipo = await this.runner.run({
        argv: [LIPO, biber, '-thin', arch, '-output', tmp],
        timeoutMs: LIPO_TIMEOUT_MS,
      });
      const lipoOutput = `${lipo.stdout}\n${lipo.stderr}`;
      const written = (await this.fs.stat(tmp).catch(() => undefined))?.type === 'file';
      if (lipo.startError || lipo.exitCode !== 0 || !written) {
        return {
          kind: 'unavailable',
          reason: `\`lipo -thin ${arch}\` failed: ${firstLine(lipo.startError?.message ?? lipoOutput)}`,
        };
      }
      await this.hooks.makeExecutable(tmp);
      const version = await this.runner.run({
        argv: [tmp, '--version'],
        timeoutMs: LIPO_TIMEOUT_MS,
      });
      const versionOutput = `${version.stdout}\n${version.stderr}`;
      if (
        version.startError ||
        version.timedOut ||
        version.exitCode !== 0 ||
        !versionOutput.includes('biber version')
      ) {
        return {
          kind: 'unavailable',
          reason: `the thin copy of biber did not run: ${firstLine(version.startError?.message ?? versionOutput)}`,
        };
      }
      await this.fs.rename(tmp, target);
      return { kind: 'ready', dir };
    } catch (error) {
      return {
        kind: 'unavailable',
        reason: `could not make a thin copy of biber: ${error instanceof Error ? error.message : String(error)}`,
      };
    } finally {
      await this.fs.remove(tmp, { force: true }).catch(() => undefined);
    }
  }

  /** The cache folder for `biber` and `arch`: the first 16 hex digits of SHA-256 over `path|size|mtime|arch`. */
  private async copyDir(biber: string, arch: string): Promise<string> {
    const stat = await this.fs.stat(biber).catch(() => undefined);
    // The Kotlin plugin keys on `File.length()` and `File.lastModified()`, which count whole milliseconds.
    const key = `${biber}|${stat?.size ?? 0}|${Math.trunc(stat?.mtimeMs ?? 0)}|${arch}`;
    return path.posix.join(this.cacheRoot, sha256Hex(key).slice(0, 16));
  }

  private async isUniversal(file: string): Promise<boolean> {
    const header = await this.hooks.readHeader(file);
    if (!header) return false;
    const magic =
      (((header[0] ?? 0) << 24) |
        ((header[1] ?? 0) << 16) |
        ((header[2] ?? 0) << 8) |
        (header[3] ?? 0)) >>>
      0;
    return FAT_MAGICS.has(magic);
  }

  /** The first executable `biber` on `pathValue`, with symbolic links resolved (TeX Live links it from `/Library/TeX/texbin`). */
  private async findOnPath(pathValue: string | undefined): Promise<string | undefined> {
    for (const dir of (pathValue ?? '').split(path.delimiter)) {
      if (dir.trim().length === 0) continue;
      const candidate = path.join(dir, 'biber');
      const stat = await this.fs.stat(candidate).catch(() => undefined);
      if (stat?.type !== 'file' || !(await this.hooks.isExecutable(candidate))) continue;
      return await this.fs.realpath(candidate).catch(() => candidate);
    }
    return undefined;
  }
}

/** The PATH value with `dir` first. Kotlin: `BiberThinCopy.routeThrough`, which sets the variable on the command line. */
export function pathWithFirst(
  dir: string,
  current: string | undefined,
  delimiter = path.delimiter,
): string {
  return current === undefined || current.length === 0 ? dir : `${dir}${delimiter}${current}`;
}
