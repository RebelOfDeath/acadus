import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RunRecord } from '../../src/model/runRecord';
import { NodeFileSystem } from '../../src/node';
import { encodeRunRecord, registerRecordServices, RunRecordStoreKey } from '../../src/records';
import { createTestWorkspace } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';

const ROOT = '/project';

function record(producer: string, stamp: string, extra: Partial<RunRecord> = {}): RunRecord {
  const runId = `${producer}-${stamp}`;
  const at = `${stamp.slice(0, 10)}T${stamp.slice(11, 19).replace(/-/g, ':')}.${stamp.slice(20, 23)}Z`;
  return {
    schema_version: 2,
    producer_id: producer,
    run_id: runId,
    runner: 'built-in',
    state: 'finished',
    state_history: [{ state: 'finished', at }],
    timestamp: at,
    exit_code: 0,
    duration_ms: 1000,
    ...extra,
  };
}

function setup(records: RunRecord[]) {
  const files: Record<string, string> = {};
  for (const r of records) files[`${ROOT}/.acadus/runs/${r.run_id}.json`] = encodeRunRecord(r);
  const { workspace, platform } = createTestWorkspace({
    root: ROOT,
    files,
    registrations: [registerRecordServices],
  });
  return { store: workspace.get(RunRecordStoreKey), platform };
}

describe('RunRecordStore', () => {
  it('lists newest first, skips unreadable and empty files, and honours limit and producer', async () => {
    const { store, platform } = setup([
      record('train', '2026-10-01T10-00-00-000'),
      record('train', '2026-10-03T10-00-00-000'),
      record('eval', '2026-10-02T10-00-00-000'),
    ]);
    await platform.fs.writeFile(`${ROOT}/.acadus/runs/bad.json`, '{nope');
    await platform.fs.writeFile(`${ROOT}/.acadus/runs/claimed.json`, '');
    await platform.fs.writeFile(`${ROOT}/.acadus/runs/train-x.out`, 'log');
    await platform.fs.mkdir(`${ROOT}/.acadus/runs/folder.json`);
    expect((await store.list()).map((r) => r.fileId)).toEqual([
      'train-2026-10-03T10-00-00-000',
      'eval-2026-10-02T10-00-00-000',
      'train-2026-10-01T10-00-00-000',
    ]);
    expect((await store.list({ limit: 1 })).map((r) => r.fileId)).toEqual([
      'train-2026-10-03T10-00-00-000',
    ]);
    expect((await store.list({ producerId: 'eval' })).map((r) => r.fileId)).toEqual([
      'eval-2026-10-02T10-00-00-000',
    ]);
  });

  it('lists nothing when there is no runs folder', async () => {
    const { workspace } = createTestWorkspace({
      root: ROOT,
      registrations: [registerRecordServices],
    });
    expect(await workspace.get(RunRecordStoreKey).list()).toEqual([]);
    expect(await workspace.get(RunRecordStoreKey).lastRunDurationMs('p')).toBe(
      Number.MAX_SAFE_INTEGER,
    );
  });

  it('puts a record without a timestamp last', async () => {
    const { store } = setup([
      record('a', '2026-10-01T10-00-00-000', { timestamp: null }),
      record('b', '2026-10-01T10-00-00-000'),
    ]);
    expect((await store.list()).map((r) => r.record.producer_id)).toEqual(['b', 'a']);
  });

  it('reads a log a record names, and refuses a name that leaves the folder', async () => {
    const { store, platform } = setup([]);
    await platform.fs.writeFile(`${ROOT}/.acadus/runs/train-1.out`, 'hello\n');
    await platform.fs.writeFile(`${ROOT}/secret.txt`, 'secret');
    expect(await store.readLog('train-1.out')).toBe('hello\n');
    expect(await store.readLog('missing.out')).toBeUndefined();
    for (const name of [
      '',
      '..',
      '.',
      '../secret.txt',
      '..\\secret.txt',
      'sub/train-1.out',
      '/etc/hosts',
    ]) {
      expect(await store.readLog(name), name).toBeUndefined();
    }
  });

  it('finds by file name or run_id', async () => {
    const { store } = setup([record('train', '2026-10-01T10-00-00-000')]);
    expect((await store.find('train-2026-10-01T10-00-00-000'))?.record.producer_id).toBe('train');
    expect(await store.find('nothing')).toBeUndefined();
  });

  it('lastRunDurationMs looks only at the producer itself and only at finished runs (L1)', async () => {
    const { store } = setup([
      // Prefix collision: "train_big" starts with "train", and its record is newer and slower.
      record('train', '2026-10-01T10-00-00-000', { duration_ms: 3000 }),
      record('train_big', '2026-10-05T10-00-00-000', { duration_ms: 600_000 }),
      record('train', '2026-10-06T10-00-00-000', {
        state: 'failed',
        exit_code: 1,
        duration_ms: 99,
      }),
      record('train', '2026-10-02T10-00-00-000', { duration_ms: 2000 }),
    ]);
    expect(await store.lastRunDurationMs('train')).toBe(2000);
    expect(await store.lastRunDurationMs('train_big')).toBe(600_000);
    expect(await store.lastRunDurationMs('tra')).toBe(Number.MAX_SAFE_INTEGER);
    expect((await store.lastFinishedRun('train'))?.run_id).toBe('train-2026-10-02T10-00-00-000');
  });

  it('a producer id that holds a file name that looks like another producer is not confused with it', async () => {
    // The file name says "a-b-..." but the record belongs to producer "a".
    const odd = record('a', '2026-10-01T10-00-00-000', {
      run_id: 'a-b-2026-10-01T10-00-00-000',
      duration_ms: 5,
    });
    const { store } = setup([odd]);
    expect(await store.lastRunDurationMs('a-b')).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('claims ids with a counter when the name is taken', async () => {
    const { store, platform } = setup([]);
    const at = Date.UTC(2026, 9, 31, 12, 30, 45, 123);
    const first = await store.claimRunId('train', at);
    const second = await store.claimRunId('train', at);
    const third = await store.claimRunId('train', at);
    expect([first, second, third]).toEqual([
      'train-2026-10-31T12-30-45-123',
      'train-2026-10-31T12-30-45-123-2',
      'train-2026-10-31T12-30-45-123-3',
    ]);
    expect(await platform.fs.readText(`${ROOT}/.acadus/runs/${first}.json`)).toBe('');
  });

  it('claims distinct ids for runs claimed at the same moment', async () => {
    const { store } = setup([]);
    const at = Date.UTC(2026, 0, 1);
    const ids = await Promise.all(Array.from({ length: 25 }, () => store.claimRunId('p', at)));
    expect(new Set(ids).size).toBe(25);
  });

  it('writes a record atomically under its file name', async () => {
    const { store, platform } = setup([]);
    const r = record('train', '2026-10-01T10-00-00-000');
    await store.write(r.run_id, r);
    expect((await store.read(r.run_id))?.producer_id).toBe('train');
    expect((await platform.fs.readDir(`${ROOT}/.acadus/runs`)).map((e) => e.name)).toEqual([
      `${r.run_id}.json`,
    ]);
  });
});

describe('RunRecordStore on disk', () => {
  const projects = useTempProjects();

  it('claims distinct ids across concurrent claimants with the exclusive create of the real file system', async () => {
    const project = await projects.create();
    const fs = new NodeFileSystem();
    const { workspace } = createTestWorkspace({
      root: project.dir,
      platform: { fs },
      registrations: [registerRecordServices],
    });
    const store = workspace.get(RunRecordStoreKey);
    const at = Date.UTC(2026, 0, 1);
    const ids = await Promise.all(Array.from({ length: 40 }, () => store.claimRunId('p', at)));
    expect(new Set(ids).size).toBe(40);
    const names = (await readdir(path.join(project.dir, '.acadus', 'runs'))).sort();
    expect(names).toHaveLength(40);
    expect((await stat(path.join(project.dir, '.acadus', 'runs', `${ids[0]}.json`))).size).toBe(0);
  });

  it('a second store claiming the same moment gets the next name (another window)', async () => {
    const project = await projects.create();
    const make = () =>
      createTestWorkspace({
        root: project.dir,
        platform: { fs: new NodeFileSystem() },
        registrations: [registerRecordServices],
      }).workspace.get(RunRecordStoreKey);
    const at = Date.UTC(2026, 0, 1);
    expect(await make().claimRunId('p', at)).toBe('p-2026-01-01T00-00-00-000');
    expect(await make().claimRunId('p', at)).toBe('p-2026-01-01T00-00-00-000-2');
  });
});
