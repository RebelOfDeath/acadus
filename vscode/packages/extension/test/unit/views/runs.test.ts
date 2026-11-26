import { createTestWorkspace } from '@acadus/core/testing';
import { describe, expect, it } from 'vitest';
import { formatDuration, formatStarted, runRow } from '../../../src/views/runs/display';
import {
  hasActiveRuns,
  listRunEntries,
  runEntryFromJson,
  schedulerDetail,
  targetOf,
} from '../../../src/views/runs/FileRunsSource';

function record(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    schema_version: 2,
    run_id: 'train-1',
    producer_id: 'train',
    runner: 'built-in',
    state: 'finished',
    state_history: [],
    timestamp: '2026-11-26T14:05:09Z',
    script: 'scripts/train.py',
    duration_ms: 1500,
    exit_code: 0,
    stdout_file: 'train-1.out',
    stderr_file: 'train-1.err',
    ...overrides,
  });
}

describe('formatStarted', () => {
  it('writes month, day and 24-hour time with English month names', () => {
    expect(formatStarted('2026-11-26T14:05:09Z', 'UTC')).toBe('Nov 26, 14:05');
    expect(formatStarted('2026-03-02T00:07:00Z', 'UTC')).toBe('Mar 2, 00:07');
  });

  it('uses the time zone it is given', () => {
    expect(formatStarted('2026-11-26T14:05:09Z', 'Asia/Tokyo')).toBe('Nov 26, 23:05');
  });

  it('shows the raw text when it is not a timestamp, and nothing for blank', () => {
    expect(formatStarted('yesterday')).toBe('yesterday');
    expect(formatStarted('2026-13-99')).toBe('2026-13-99');
    expect(formatStarted('')).toBe('');
    expect(formatStarted(null)).toBe('');
  });
});

describe('formatDuration', () => {
  it('has one decimal and a point', () => {
    expect(formatDuration(1500)).toBe('1.5 s');
    expect(formatDuration(0)).toBe('0.0 s');
    expect(formatDuration(61_234)).toBe('61.2 s');
  });
  it('is empty for no value', () => {
    expect(formatDuration(null)).toBe('');
    expect(formatDuration(Number.NaN)).toBe('');
  });
});

describe('runEntryFromJson', () => {
  it('reads a version 2 record', () => {
    expect(runEntryFromJson('train-1', record())).toMatchObject({
      runId: 'train-1',
      producerId: 'train',
      state: 'finished',
      runner: 'built-in',
      target: 'local',
      durationMs: 1500,
      stderrFile: 'train-1.err',
    });
  });

  it('uses the file name when the record has no run id, and derives the state of a version 1 record', () => {
    const v1 = JSON.stringify({
      producer_id: 'p',
      timestamp: '2026-01-01T00:00:00Z',
      exit_code: 2,
      stderr_file: 'x.err',
    });
    expect(runEntryFromJson('p-20260101', v1)).toMatchObject({
      runId: 'p-20260101',
      state: 'failed',
      exitCode: 2,
      runner: 'built-in',
    });
    expect(
      runEntryFromJson('c', JSON.stringify({ producer_id: 'p', cancelled: true }))?.state,
    ).toBe('cancelled');
    expect(
      runEntryFromJson('t', JSON.stringify({ producer_id: 'p', timed_out: true }))?.state,
    ).toBe('failed');
    expect(runEntryFromJson('ok', JSON.stringify({ producer_id: 'p', exit_code: 0 }))?.state).toBe(
      'finished',
    );
  });

  it('is undefined for text that is not a record', () => {
    expect(runEntryFromJson('x', '{not json')).toBeUndefined();
    expect(runEntryFromJson('x', '[]')).toBeUndefined();
    expect(runEntryFromJson('x', '')).toBeUndefined();
    expect(
      runEntryFromJson('x', JSON.stringify({ schema_version: 9, producer_id: 'p' })),
    ).toBeUndefined();
  });

  it('keeps going when optional fields have the wrong type', () => {
    const entry = runEntryFromJson(
      'x',
      JSON.stringify({ producer_id: 'p', state: 'finished', duration_ms: 'soon' }),
    );
    expect(entry === undefined || entry.durationMs === null).toBe(true);
  });
});

describe('target and scheduler detail', () => {
  it('names the target, else its host kind, else local for the built-in runner', () => {
    expect(targetOf({ target: { name: 'cluster' } }, 'acadus-exp')).toBe('cluster');
    expect(targetOf({ target: { host: { kind: 'ssh' } } }, 'acadus-exp')).toBe('ssh');
    expect(targetOf({}, 'built-in')).toBe('local');
    expect(targetOf({}, 'acadus-exp')).toBeNull();
    expect(targetOf({ target: 'cluster' }, 'acadus-exp')).toBeNull();
  });

  it('collects scheduler keys it does not know in advance', () => {
    expect(
      schedulerDetail({
        scheduler_state: 'PENDING',
        scheduler_detail: 'Priority',
        slurm_job: 4711,
        unrelated: 'x',
        scheduler: { pending_reason: 'Resources' },
        target: { scheduler: { slurm_partition: 'gpu' } },
      }),
    ).toBe(
      'scheduler state: PENDING, scheduler detail: Priority, slurm job: 4711, pending reason: Resources, slurm partition: gpu',
    );
  });

  it('is null with no scheduler keys, ignores blank values and repeats once', () => {
    expect(schedulerDetail({ a: 1 })).toBeNull();
    expect(schedulerDetail({ scheduler_state: ' ' })).toBeNull();
    expect(schedulerDetail({ scheduler_state: 'X', scheduler: { scheduler_state: 'X' } })).toBe(
      'scheduler state: X',
    );
  });
});

describe('runRow', () => {
  const entry = (overrides = {}) => runEntryFromJson('r', record(overrides))!;

  it('says "failed, exit N", "failed" and "timed out"', () => {
    expect(runRow(entry({ state: 'failed', exit_code: 2 }), 'UTC')).toMatchObject({
      state: 'failed',
      stateText: 'failed, exit 2',
    });
    expect(runRow(entry({ state: 'failed', exit_code: null }), 'UTC')).toMatchObject({
      stateText: 'failed',
    });
    expect(runRow(entry({ state: 'failed', timed_out: true }), 'UTC')).toMatchObject({
      state: 'timed-out',
      stateText: 'timed out',
    });
  });

  it('marks queued and running rows as active and acadus-exp rows as via exp', () => {
    expect(runRow(entry({ state: 'running', runner: 'acadus-exp' }), 'UTC')).toMatchObject({
      active: true,
      viaExp: true,
    });
    expect(runRow(entry({ state: 'finished' }), 'UTC')).toMatchObject({
      active: false,
      viaExp: false,
    });
  });

  it('formats the columns and notes whether there are logs', () => {
    expect(runRow(entry(), 'UTC')).toMatchObject({
      id: 'train-1',
      producer: 'train',
      scriptExtension: 'py',
      started: 'Nov 26, 14:05',
      duration: '1.5 s',
      target: 'local',
      hasLogs: true,
    });
    expect(runRow(entry({ stdout_file: null, stderr_file: null }), 'UTC').hasLogs).toBe(false);
  });
});

describe('listRunEntries', () => {
  const files = {
    '/project/.acadus/runs/a.json': record({ run_id: 'a', timestamp: '2026-11-26T10:00:00Z' }),
    '/project/.acadus/runs/b.json': record({
      run_id: 'b',
      timestamp: '2026-11-26T12:00:00Z',
      state: 'running',
    }),
    '/project/.acadus/runs/c.json': record({ run_id: 'c', timestamp: null }),
    '/project/.acadus/runs/broken.json': '{nope',
    '/project/.acadus/runs/empty.json': '',
    '/project/.acadus/runs/a.out': 'log',
    '/project/.acadus/runs/dir.json/inner.txt': 'x',
  };

  it('lists readable records newest first, record without a time last, skipping the rest', async () => {
    const { workspace } = createTestWorkspace({ files });
    expect((await listRunEntries(workspace)).map((e) => e.runId)).toEqual(['b', 'a', 'c']);
  });

  it('limits the list', async () => {
    const { workspace } = createTestWorkspace({ files });
    expect((await listRunEntries(workspace, 2)).map((e) => e.runId)).toEqual(['b', 'a']);
  });

  it('is empty without a runs folder', async () => {
    const { workspace } = createTestWorkspace({ files: { '/project/x': '' } });
    expect(await listRunEntries(workspace)).toEqual([]);
    expect(await hasActiveRuns(workspace)).toBe(false);
  });

  it('finds an active run', async () => {
    const { workspace } = createTestWorkspace({ files });
    expect(await hasActiveRuns(workspace)).toBe(true);
  });

  it('copes with a thousand records', async () => {
    const many: Record<string, string> = {};
    for (let i = 0; i < 1000; i++) {
      many[`/project/.acadus/runs/r${i}.json`] = record({
        run_id: `r${i}`,
        timestamp: `2026-01-01T00:${String(i % 60).padStart(2, '0')}:00Z`,
      });
    }
    const { workspace } = createTestWorkspace({ files: many });
    expect(await listRunEntries(workspace)).toHaveLength(200);
  });
});
