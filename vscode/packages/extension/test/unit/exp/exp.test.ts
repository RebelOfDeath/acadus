import { describe, expect, it } from 'vitest';
import type { ExpRunSummary, ExpTarget, ExpTargetList, ResumedRunEnd } from '@acadus/core';
import { targetPickItems } from '../../../src/exp/targetChoice';
import { resumedRunOf } from '../../../src/exp/resumedRun';

function target(name: string, extra: Partial<ExpTarget> = {}): ExpTarget {
  return {
    name,
    valid: true,
    isDefault: false,
    host: '',
    scheduler: '',
    env: '',
    problems: [],
    implicit: false,
    ...extra,
  };
}

function list(targets: ExpTarget[], defaultName: string | null = null): ExpTargetList {
  return { targets, default: defaultName, problems: [] };
}

describe('targetPickItems', () => {
  const targets = list(
    [
      target('local', { isDefault: true }),
      target('hpc', { host: 'login.example.org', scheduler: 'slurm' }),
      target('broken', { valid: false }),
    ],
    'local',
  );

  it('offers only valid targets with the host and scheduler as description', () => {
    const items = targetPickItems(targets, undefined, undefined);
    expect(items.map((i) => i.value)).toEqual(['local', 'hpc']);
    expect(items.find((i) => i.value === 'hpc')?.description).toBe('login.example.org, slurm');
  });

  it('puts the target used last time first and says so', () => {
    const items = targetPickItems(targets, 'hpc', undefined);
    expect(items.map((i) => i.value)).toEqual(['hpc', 'local']);
    expect(items[0]?.detail).toBe('used last time for this producer');
    expect(items[1]?.detail).toBe('default');
  });

  it('falls back to the producer target, then the default, and skips an invalid or deleted choice', () => {
    expect(targetPickItems(targets, undefined, 'hpc')[0]?.value).toBe('hpc');
    expect(targetPickItems(targets, 'broken', undefined)[0]?.value).toBe('local');
    expect(targetPickItems(targets, 'gone', 'also-gone')[0]?.value).toBe('local');
  });

  it('is empty without valid targets', () => {
    expect(targetPickItems(list([target('x', { valid: false })]), undefined, undefined)).toEqual(
      [],
    );
    expect(targetPickItems(list([]), undefined, undefined)).toEqual([]);
  });
});

function end(summary: Partial<ExpRunSummary>, lostContact?: string): ResumedRunEnd {
  return {
    summary: {
      runId: 'r1',
      producerId: 'train',
      state: 'finished',
      exitCode: 0,
      target: null,
      jobId: null,
      durationMs: null,
      timedOut: false,
      cancelled: false,
      record: null,
      stdoutFile: null,
      stderrFile: null,
      reason: null,
      code: null,
      warnings: [],
      raw: {},
      ...summary,
    },
    watched: { summary: null, stdout: '', stderr: '', cancelRequested: false },
    lostContact,
  };
}

describe('resumedRunOf (RUN-33)', () => {
  it('maps each end state to an outcome and keeps the producer', () => {
    expect(resumedRunOf(end({ state: 'finished' }))).toEqual({
      runId: 'r1',
      outcome: 'finished',
      producerId: 'train',
    });
    expect(resumedRunOf(end({ state: 'cancelled' })).outcome).toBe('cancelled');
    expect(resumedRunOf(end({ state: 'lost' })).outcome).toBe('lost');
  });

  it('reports a failure with its exit code and reason', () => {
    expect(resumedRunOf(end({ state: 'failed', exitCode: 3, reason: 'out of memory' }))).toEqual({
      runId: 'r1',
      outcome: 'failed',
      exitCode: 3,
      reason: 'out of memory',
      producerId: 'train',
    });
    expect(resumedRunOf(end({ state: null })).outcome).toBe('failed');
  });

  it('reports lost contact before looking at the state, and names a run without an id', () => {
    expect(
      resumedRunOf(end({ state: 'running' }, 'acadus-exp did not answer in time')),
    ).toMatchObject({
      outcome: 'lost-contact',
      reason: 'acadus-exp did not answer in time',
    });
    expect(resumedRunOf(end({ runId: null })).runId).toBe('unknown');
  });
});
