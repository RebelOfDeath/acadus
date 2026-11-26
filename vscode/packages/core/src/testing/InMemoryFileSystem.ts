import path from 'node:path';
import { sha256Hash } from '../node/hash';
import type {
  DirEntry,
  FileStat,
  FileSystem,
  FileType,
  RemoveOptions,
  WriteOptions,
} from '../contracts';

type Node =
  | { kind: 'file'; data: Uint8Array; mtimeMs: number }
  | { kind: 'directory'; mtimeMs: number }
  | { kind: 'symlink'; target: string; mtimeMs: number };

type Operation =
  'readFile' | 'writeFile' | 'rename' | 'readDir' | 'stat' | 'mkdir' | 'remove' | 'copy';

function err(code: string, message: string, p: string): Error {
  return Object.assign(new Error(`${code}: ${message}, '${p}'`), { code });
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');

/**
 * A {@link FileSystem} in memory, with POSIX paths (`/project/a.txt`) on every platform. Directories must
 * exist before files are written into them unless `createParents` applies. Supports symbolic links
 * (`symlink`), modification times from a counter you control, and one-shot fault injection with `failNext`.
 */
export class InMemoryFileSystem implements FileSystem {
  private readonly nodes = new Map<string, Node>();
  private clock = 1_000_000;
  private tempCounter = 0;
  private readonly failures = new Map<Operation, Error[]>();
  /** Paths of every `writeFile` call (the temporary file of an atomic write included), oldest first. */
  readonly writes: string[] = [];

  constructor(files: Record<string, string | Uint8Array> = {}) {
    this.nodes.set('/', { kind: 'directory', mtimeMs: this.clock });
    for (const [file, content] of Object.entries(files)) this.setFile(file, content);
  }

  /** Create a file and its parent folders without any fault injection. */
  setFile(file: string, content: string | Uint8Array): void {
    const abs = this.norm(file);
    this.mkdirSync(path.posix.dirname(abs));
    this.nodes.set(abs, { kind: 'file', data: this.bytes(content), mtimeMs: this.tick() });
  }

  /** Create a symbolic link at `link` pointing at `target`. */
  symlink(target: string, link: string): void {
    const abs = this.norm(link);
    this.mkdirSync(path.posix.dirname(abs));
    this.nodes.set(abs, { kind: 'symlink', target, mtimeMs: this.tick() });
  }

  /** Set the modification time of a path. */
  touch(file: string, mtimeMs: number): void {
    const node = this.nodes.get(this.norm(file));
    if (node) node.mtimeMs = mtimeMs;
  }

  /** Make the next call of `operation` reject with `error`. Calls queue up in order. */
  failNext(
    operation: Operation,
    error: Error = Object.assign(new Error('EIO: injected failure'), { code: 'EIO' }),
  ): void {
    const list = this.failures.get(operation) ?? [];
    list.push(error);
    this.failures.set(operation, list);
  }

  /** All paths under `/`, sorted, for assertions. Folders end without a slash. */
  paths(): string[] {
    return [...this.nodes.keys()].filter((p) => p !== '/').sort();
  }

  private bytes(content: string | Uint8Array): Uint8Array {
    return typeof content === 'string' ? encoder.encode(content) : new Uint8Array(content);
  }

  private tick(): number {
    return this.clock++;
  }

  private norm(p: string): string {
    const posix = p.replaceAll('\\', '/');
    if (!posix.startsWith('/'))
      throw new Error(`InMemoryFileSystem needs absolute paths, got '${p}'`);
    return path.posix.normalize(posix).replace(/(.)\/$/, '$1');
  }

  private check(operation: Operation): void {
    const error = this.failures.get(operation)?.shift();
    if (error) throw error;
  }

  private mkdirSync(dir: string): void {
    const parts = dir.split('/').filter(Boolean);
    let current = '';
    for (const part of parts) {
      current += `/${part}`;
      const node = this.nodes.get(current);
      if (!node) this.nodes.set(current, { kind: 'directory', mtimeMs: this.tick() });
      else if (node.kind !== 'directory') throw err('ENOTDIR', 'not a directory', current);
    }
  }

  /** Follow symbolic links, at most 40 hops. */
  private resolveLinks(abs: string): string {
    let current = abs;
    for (let hops = 0; hops < 40; hops++) {
      const node = this.nodes.get(current);
      if (node?.kind !== 'symlink') return current;
      current = path.posix.isAbsolute(node.target)
        ? path.posix.normalize(node.target)
        : path.posix.normalize(path.posix.join(path.posix.dirname(current), node.target));
    }
    throw err('ELOOP', 'too many symbolic links', abs);
  }

  private typeOf(node: Node): FileType {
    return node.kind === 'file' ? 'file' : node.kind === 'directory' ? 'directory' : 'symlink';
  }

  readFile(file: string): Promise<Uint8Array> {
    return this.guard(() => {
      this.check('readFile');
      const abs = this.resolveLinks(this.norm(file));
      const node = this.nodes.get(abs);
      if (!node) throw err('ENOENT', 'no such file', file);
      if (node.kind !== 'file') throw err('EISDIR', 'illegal operation on a directory', file);
      return new Uint8Array(node.data);
    });
  }

  async hashFile(file: string): Promise<string> {
    return sha256Hash(await this.readFile(file));
  }

  async readText(file: string): Promise<string> {
    return decoder.decode(await this.readFile(file));
  }

  writeFile(file: string, data: string | Uint8Array, options: WriteOptions = {}): Promise<void> {
    return this.guard(() => {
      this.check('writeFile');
      const abs = this.resolveLinks(this.norm(file));
      this.writes.push(abs);
      const dir = path.posix.dirname(abs);
      if (options.createParents ?? true) this.mkdirSync(dir);
      else if (this.nodes.get(dir)?.kind !== 'directory')
        throw err('ENOENT', 'no such directory', dir);
      const existing = this.nodes.get(abs);
      if (existing?.kind === 'directory') throw err('EISDIR', 'is a directory', file);
      this.nodes.set(abs, { kind: 'file', data: this.bytes(data), mtimeMs: this.tick() });
    });
  }

  createExclusive(file: string, data: string | Uint8Array): Promise<void> {
    return this.guard(() => {
      this.check('writeFile');
      const abs = this.norm(file);
      this.mkdirSync(path.posix.dirname(abs));
      if (this.nodes.has(abs)) throw err('EEXIST', 'file already exists', file);
      this.writes.push(abs);
      this.nodes.set(abs, { kind: 'file', data: this.bytes(data), mtimeMs: this.tick() });
    });
  }

  async writeFileAtomic(
    file: string,
    data: string | Uint8Array,
    options: WriteOptions = {},
  ): Promise<void> {
    const abs = this.norm(file);
    const dir = path.posix.dirname(abs);
    if (options.createParents ?? true) await this.mkdir(dir);
    const temp = path.posix.join(dir, `.${path.posix.basename(abs)}.${this.tempCounter++}.tmp`);
    try {
      await this.writeFile(temp, data, { createParents: false });
      await this.rename(temp, abs);
    } catch (error) {
      this.nodes.delete(temp);
      throw error;
    }
  }

  stat(file: string): Promise<FileStat | undefined> {
    return this.guard(() => {
      this.check('stat');
      let abs: string;
      try {
        abs = this.resolveLinks(this.norm(file));
      } catch {
        return undefined;
      }
      const node = this.nodes.get(abs);
      return node ? this.toStat(node) : undefined;
    });
  }

  lstat(file: string): Promise<FileStat | undefined> {
    return this.guard(() => {
      const node = this.nodes.get(this.norm(file));
      return node ? this.toStat(node) : undefined;
    });
  }

  private toStat(node: Node): FileStat {
    return {
      type: this.typeOf(node),
      size: node.kind === 'file' ? node.data.length : 0,
      mtimeMs: node.mtimeMs,
    };
  }

  readDir(dir: string): Promise<DirEntry[]> {
    return this.guard(() => {
      this.check('readDir');
      const abs = this.resolveLinks(this.norm(dir));
      const node = this.nodes.get(abs);
      if (!node) throw err('ENOENT', 'no such directory', dir);
      if (node.kind !== 'directory') throw err('ENOTDIR', 'not a directory', dir);
      const prefix = abs === '/' ? '/' : `${abs}/`;
      const out: DirEntry[] = [];
      for (const [p, child] of this.nodes) {
        if (p !== abs && p.startsWith(prefix) && !p.slice(prefix.length).includes('/')) {
          out.push({ name: p.slice(prefix.length), type: this.typeOf(child) });
        }
      }
      return out;
    });
  }

  mkdir(dir: string, options: { recursive?: boolean } = {}): Promise<void> {
    return this.guard(() => {
      this.check('mkdir');
      const abs = this.norm(dir);
      if (options.recursive ?? true) {
        this.mkdirSync(abs);
        return;
      }
      const parent = path.posix.dirname(abs);
      if (this.nodes.get(parent)?.kind !== 'directory')
        throw err('ENOENT', 'no such directory', parent);
      if (this.nodes.has(abs)) throw err('EEXIST', 'file exists', dir);
      this.nodes.set(abs, { kind: 'directory', mtimeMs: this.tick() });
    });
  }

  remove(target: string, options: RemoveOptions = {}): Promise<void> {
    return this.guard(() => {
      this.check('remove');
      const abs = this.norm(target);
      const node = this.nodes.get(abs);
      if (!node) {
        if (options.force) return;
        throw err('ENOENT', 'no such file or directory', target);
      }
      if (node.kind === 'directory') {
        const prefix = `${abs}/`;
        const children = [...this.nodes.keys()].filter((p) => p.startsWith(prefix));
        if (children.length > 0 && !options.recursive)
          throw err('ENOTEMPTY', 'directory not empty', target);
        for (const child of children) this.nodes.delete(child);
      }
      this.nodes.delete(abs);
    });
  }

  rename(from: string, to: string): Promise<void> {
    return this.guard(() => {
      this.check('rename');
      const a = this.norm(from);
      const b = this.norm(to);
      const node = this.nodes.get(a);
      if (!node) throw err('ENOENT', 'no such file or directory', from);
      const parent = path.posix.dirname(b);
      if (this.nodes.get(parent)?.kind !== 'directory')
        throw err('ENOENT', 'no such directory', parent);
      const existing = this.nodes.get(b);
      if (existing?.kind === 'directory' && node.kind !== 'directory')
        throw err('EISDIR', 'is a directory', to);
      const moved = [...this.nodes.entries()].filter(([p]) => p === a || p.startsWith(`${a}/`));
      for (const [p] of moved) this.nodes.delete(p);
      for (const [p, n] of moved) this.nodes.set(b + p.slice(a.length), n);
    });
  }

  copy(from: string, to: string, options: { recursive?: boolean } = {}): Promise<void> {
    return this.guard(() => {
      this.check('copy');
      const a = this.norm(from);
      const b = this.norm(to);
      const node = this.nodes.get(a);
      if (!node) throw err('ENOENT', 'no such file or directory', from);
      if (node.kind === 'directory' && !options.recursive)
        throw err('EISDIR', 'is a directory', from);
      this.mkdirSync(path.posix.dirname(b));
      const entries = [...this.nodes.entries()].filter(([p]) => p === a || p.startsWith(`${a}/`));
      for (const [p, n] of entries) {
        const copy: Node =
          n.kind === 'file'
            ? { kind: 'file', data: new Uint8Array(n.data), mtimeMs: this.tick() }
            : { ...n, mtimeMs: this.tick() };
        this.nodes.set(b + p.slice(a.length), copy);
      }
    });
  }

  realpath(file: string): Promise<string> {
    return this.guard(() => {
      const abs = this.resolveLinks(this.norm(file));
      if (!this.nodes.has(abs)) throw err('ENOENT', 'no such file or directory', file);
      return abs;
    });
  }

  makeTempDir(prefix: string): Promise<string> {
    return this.guard(() => {
      const dir = `/tmp/${prefix}${(this.tempCounter++).toString(36).padStart(6, '0')}`;
      this.mkdirSync(dir);
      return dir;
    });
  }

  private guard<T>(work: () => T): Promise<T> {
    try {
      return Promise.resolve(work());
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }
}
