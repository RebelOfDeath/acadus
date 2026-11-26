import { describe, expect, it } from 'vitest';
import type { ExpRunSummary, ExpTarget, ExpTargetList, ResumedRunEnd } from '@acadus/core';
import { preselectTarget, shouldAskForTarget } from '../../../src/forms';
import { toCheckResult, toTargetList } from '../../../src/exp/targetAdapter';
import { resumedRunOf } from '../../../src/exp/resumedRun';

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

describe('the target list for the picker of the forms (RUN-36, ACT-104)', () => {
  const core = list(
    [
      target('laptop', { isDefault: true, host: 'local', scheduler: 'direct', env: 'venv' }),
      target('box', { host: 'gpu-box', scheduler: 'direct' }),
      target('bad', { valid: false, problems: ['unknown host'] }),
    ],
    'laptop',
  );

  it('carries the summary, the problems and the implicit flag', () => {
    const converted = toTargetList(core);
    expect(converted.targets.map((t) => t.summary)).toEqual([
      'local, direct, venv',
      'gpu-box, direct',
      '',
    ]);
    expect(converted.targets[2]?.problems).toEqual(['unknown host']);
    expect(converted.error).toBeNull();
    expect(toTargetList({ ...core, error: 'acadus-exp is not installed' }).error).toBe(
      'acadus-exp is not installed',
    );
  });

  it('preselects the default target, else the first valid one, and none without a valid one', () => {
    expect(toTargetList(core).preselected?.name).toBe('laptop');
    expect(toTargetList(list([target('a'), target('b')])).preselected?.name).toBe('a');
    expect(toTargetList(list([target('x', { valid: false })])).preselected).toBeUndefined();
  });

  it('works with the picker rules: the last choice wins, and it asks only with several valid targets', () => {
    const converted = toTargetList(core);
    expect(preselectTarget(converted, 'box', undefined)?.name).toBe('box');
    expect(preselectTarget(converted, 'bad', undefined)?.name).toBe('laptop');
    expect(preselectTarget(converted, undefined, 'box')?.name).toBe('box');
    expect(shouldAskForTarget('acadus-exp', converted)).toBe(true);
    expect(shouldAskForTarget('built-in', converted)).toBe(false);
    expect(shouldAskForTarget('acadus-exp', toTargetList(list([target('only')])))).toBe(false);
  });
});

describe('toCheckResult', () => {
  it('maps a passing check, a failing one and a check that did not run', () => {
    const ok = toCheckResult({ target: 'box', checks: [], failed: 0, warnings: 0 });
    expect(ok).toMatchObject({ ok: true, error: null, failed: 0, target: 'box' });
    const bad = toCheckResult({
      target: 'box',
      checks: [{ check: 'ssh', status: 'failed', message: 'no route' }],
      failed: 1,
      warnings: 0,
    });
    expect(bad.ok).toBe(false);
    expect(bad.checks).toHaveLength(1);
    const none = toCheckResult({
      target: '',
      checks: [],
      failed: 0,
      warnings: 0,
      error: 'not installed',
    });
    expect(none.ok).toBe(false);
    expect(none.error).toBe('not installed');
  });
});
