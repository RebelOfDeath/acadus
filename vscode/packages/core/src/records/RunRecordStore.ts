import { open } from 'node:fs/promises';
import path from 'node:path';
import type { AcadusWorkspace } from '../contracts/workspace';
import type { FileSystem } from '../contracts/fs';
import { serviceKey } from '../contracts/workspace';
import type { RunRecord } from '../model/runRecord';
import { isFinishedRecord } from '../model/runRecord';
import { NodeFileSystem } from '../node/NodeFileSystem';
import { runIdStamp } from './instants';
import { encodeRunRecord, parseRunRecord } from './RunRecords';

/** A record read from `.acadus/runs/`, with the name of its file (without `.json`). */
export interface LoadedRun {
  /** The file name without `.json`. For every run the plugin or acadus-exp wrote it equals `record.run_id`. */
  readonly fileId: string;
  readonly record: RunRecord;
}

/** Reads, finds and writes the run records of one project (`.acadus/runs/<run id>.json`). */
export interface RunRecordStore {
  /** Absolute path of `.acadus/runs`. */
  runsDir(): string;
  /**
   * The text of a log file a record names (`stdout_file`, `stderr_file`) in `.acadus/runs/`, or `undefined` when there is
   * none. A name with a path separator or a `..` is refused (`undefined`), so a record cannot point outside the folder.
   * The bytes are decoded as UTF-8; hashes are of the file's bytes, not of this text. Kotlin: `readRunLog`.
   */
  readLog(name: string): Promise<string | undefined>;
  /** The record in `<fileId>.json`, or `undefined` when the file is missing, empty (a claimed id) or unreadable. */
  read(fileId: string): Promise<RunRecord | undefined>;
  /**
   * Every readable record, newest first by `timestamp` (a record without one sorts last), optionally only those of one
   * producer and at most `limit`. Unreadable and empty files are skipped.
   */
  list(options?: { producerId?: string; limit?: number }): Promise<LoadedRun[]>;
  /** The record whose file name or `run_id` is `runId` (files are checked in the order of their names). */
  find(runId: string): Promise<LoadedRun | undefined>;
  /** Write `record` atomically to `<fileId>.json`. The record is written as version 2. */
  write(fileId: string, record: RunRecord): Promise<void>;
  /**
   * Claim a run id `<producerId>-<UTC time to the millisecond>`, with `-2`, `-3`, ... when the name is taken, by
   * creating the empty file `<id>.json` exclusively. The record overwrites that file when the run ends.
   */
  claimRunId(producerId: string, at: Date | number): Promise<string>;
  /** Delete the placeholder of a claimed id when nothing was written to it (the run died first). A written record is kept. */
  releaseClaim(runId: string): Promise<void>;
  /**
   * The most recent finished run of `producerId`, by record timestamp. Only records whose `producer_id` is exactly
   * `producerId` count: the Kotlin lookup matched file names by prefix and could pick another producer's record.
   */
  lastFinishedRun(producerId: string): Promise<RunRecord | undefined>;
  /** `duration_ms` of {@link lastFinishedRun}, or `Number.MAX_SAFE_INTEGER` when there is none (such a producer counts as too slow to auto-run). */
  lastRunDurationMs(producerId: string): Promise<number>;
}

export const RunRecordStoreKey = serviceKey<RunRecordStore>('acadus.runRecords');

const READ_CONCURRENCY = 32;

/** Create `file` only when it does not exist. `true` when this call created it. */
async function createExclusively(fs: FileSystem, file: string): Promise<boolean> {
  if (fs instanceof NodeFileSystem) {
    try {
      const handle = await open(file, 'wx');
      await handle.close();
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
      throw error;
    }
  }
  // Other file systems (the in-memory double) have no exclusive create. This is atomic within one process.
  if ((await fs.lstat(file)) !== undefined) return false;
  await fs.writeFile(file, '');
  return true;
}

/** Names being claimed in this process, so two concurrent claims cannot both pass the `lstat` fallback above. */
const claiming = new Set<string>();

export class RunRecordStoreImpl implements RunRecordStore {
  constructor(private readonly workspace: AcadusWorkspace) {}

  private get fs(): FileSystem {
    return this.workspace.platform.fs;
  }

  runsDir(): string {
    return this.workspace.resolve('.acadus', 'runs');
  }

  private async names(): Promise<string[]> {
    let entries;
    try {
      entries = await this.fs.readDir(this.runsDir());
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') return [];
      throw error;
    }
    return entries
      .filter(
        (e) => e.type !== 'directory' && e.name.endsWith('.json') && e.name.length > '.json'.length,
      )
      .map((e) => e.name.slice(0, -'.json'.length))
      .sort();
  }

  async readLog(name: string): Promise<string | undefined> {
    if (name.length === 0 || /[\\/]/.test(name) || name === '..' || name === '.') return undefined;
    try {
      return await this.fs.readText(path.join(this.runsDir(), name));
    } catch {
      return undefined;
    }
  }

  async read(fileId: string): Promise<RunRecord | undefined> {
    let text: string;
    try {
      text = await this.fs.readText(path.join(this.runsDir(), `${fileId}.json`));
    } catch {
      return undefined;
    }
    if (text.length === 0) return undefined;
    try {
      return parseRunRecord(text, fileId);
    } catch {
      return undefined;
    }
  }

  private async readAll(names: string[]): Promise<LoadedRun[]> {
    const loaded: LoadedRun[] = [];
    for (let start = 0; start < names.length; start += READ_CONCURRENCY) {
      const batch = names.slice(start, start + READ_CONCURRENCY);
      const records = await Promise.all(batch.map((name) => this.read(name)));
      batch.forEach((fileId, i) => {
        const record = records[i];
        if (record !== undefined) loaded.push({ fileId, record });
      });
    }
    return loaded;
  }

  async list(options: { producerId?: string; limit?: number } = {}): Promise<LoadedRun[]> {
    const all = await this.readAll(await this.names());
    const wanted =
      options.producerId === undefined
        ? all
        : all.filter((run) => run.record.producer_id === options.producerId);
    const sorted = wanted.sort((a, b) => {
      const x = b.record.timestamp ?? '';
      const y = a.record.timestamp ?? '';
      return x < y ? -1 : x > y ? 1 : 0;
    });
    return options.limit === undefined ? sorted : sorted.slice(0, Math.max(0, options.limit));
  }

  async find(runId: string): Promise<LoadedRun | undefined> {
    for (const fileId of await this.names()) {
      const record = await this.read(fileId);
      if (record === undefined) continue;
      if (fileId === runId || record.run_id === runId) return { fileId, record };
    }
    return undefined;
  }

  async write(fileId: string, record: RunRecord): Promise<void> {
    await this.fs.writeFileAtomic(
      path.join(this.runsDir(), `${fileId}.json`),
      encodeRunRecord(record),
    );
  }

  async claimRunId(producerId: string, at: Date | number): Promise<string> {
    const dir = this.runsDir();
    await this.fs.mkdir(dir);
    const base = `${producerId}-${runIdStamp(at)}`;
    let candidate = base;
    let n = 2;
    for (;;) {
      const file = path.join(dir, `${candidate}.json`);
      if (!claiming.has(file)) {
        claiming.add(file);
        try {
          if (await createExclusively(this.fs, file)) return candidate;
        } finally {
          claiming.delete(file);
        }
      }
      candidate = `${base}-${n++}`;
    }
  }

  async releaseClaim(runId: string): Promise<void> {
    const file = path.join(this.runsDir(), `${runId}.json`);
    const stat = await this.fs.lstat(file);
    if (stat?.type === 'file' && stat.size === 0) await this.fs.remove(file, { force: true });
  }

  async lastFinishedRun(producerId: string): Promise<RunRecord | undefined> {
    // File names start with the producer id, which narrows what is read; the record decides which are the producer's.
    const prefix = `${producerId}-`;
    const names = (await this.names()).filter((name) => name.startsWith(prefix));
    const runs = (await this.readAll(names)).filter(
      (run) => run.record.producer_id === producerId && isFinishedRecord(run.record),
    );
    runs.sort((a, b) => {
      const x = b.record.timestamp ?? '';
      const y = a.record.timestamp ?? '';
      return x < y ? -1 : x > y ? 1 : 0;
    });
    return runs[0]?.record;
  }

  async lastRunDurationMs(producerId: string): Promise<number> {
    const record = await this.lastFinishedRun(producerId);
    return record?.duration_ms ?? Number.MAX_SAFE_INTEGER;
  }
}
