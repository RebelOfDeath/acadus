import { describe, expect, it } from 'vitest';
import {
  extraStatus,
  isActiveSummary,
  isLocalTarget,
  isSettledSummary,
  parseRunSummary,
  preselectedTarget,
  targetSummary,
} from '../../src/exp';
import { lastJsonLine } from '../../src/exp/jsonAccess';
import type { JsonObject } from '../../src/model/json';

const obj = (value: unknown) => JSON.parse(JSON.stringify(value)) as JsonObject;

describe('run summaries (RUN-23, RUN-25, RUN-49)', () => {
  it('reads every field and keeps the raw keys', () => {
    const json = obj({
      run_id: 'train-1',
      producer_id: 'train',
      state: 'failed',
      exit_code: 3,
      target: 'box',
      job_id: '77',
      duration_ms: 1500,
      timed_out: true,
      cancelled: false,
      record: '/p/.acadus/runs/train-1.json',
      stdout_file: 'train-1.out',
      stderr_file: 'train-1.err',
      reason: 'boom',
      code: 'x',
      warnings: ['a', 'b', 3, null],
      slurm_state: 'PENDING',
      future_field: 1,
    });
    const s = parseRunSummary(json);
    expect(s).toMatchObject({
      runId: 'train-1',
      producerId: 'train',
      state: 'failed',
      exitCode: 3,
      target: 'box',
      jobId: '77',
      durationMs: 1500,
      timedOut: true,
      cancelled: false,
      stdoutFile: 'train-1.out',
      reason: 'boom',
      code: 'x',
      warnings: ['a', 'b', '3'],
    });
    expect(s.raw['future_field']).toBe(1);
  });

  it('reads an empty object as all null and a target object as no name', () => {
    const s = parseRunSummary(obj({ target: { name: 'x' }, exit_code: 'n', duration_ms: 1.5 }));
    expect(s.runId).toBeNull();
    expect(s.target).toBeNull();
    expect(s.exitCode).toBeNull();
    expect(s.durationMs).toBeNull();
    expect(s.timedOut).toBe(false);
    expect(s.warnings).toEqual([]);
  });

  it('knows active and settled states; lost is settled but not active', () => {
    const state = (value: string | null) => ({ state: value });
    expect(isActiveSummary(state('queued'))).toBe(true);
    expect(isActiveSummary(state('running'))).toBe(true);
    expect(isActiveSummary(state('lost'))).toBe(false);
    for (const settled of ['finished', 'failed', 'cancelled', 'lost']) {
      expect(isSettledSummary(state(settled))).toBe(true);
    }
    expect(isSettledSummary(state('queued'))).toBe(false);
    expect(isSettledSummary(state(null))).toBe(false);
  });

  it('testTheTabSeesSchedulerKeysItDoesNotKnow (RUN-49)', () => {
    expect(extraStatus(obj({ slurm_state: 'PENDING', pending_reason: 'Priority' }))).toBe(
      'slurm state: PENDING, pending reason: Priority',
    );
    expect(
      extraStatus(obj({ scheduler_state: 'PENDING', scheduler_detail: 'Priority', slurm_job: 12 })),
    ).toBe('scheduler state: PENDING, scheduler detail: Priority, slurm job: 12');
    expect(extraStatus(obj({ state: 'running', exit_code: 1 }))).toBeNull();
    expect(extraStatus(null)).toBeNull();
  });

  it('reads the scheduler and target.scheduler objects, skips blanks and non-scalars, and lists a pair once', () => {
    expect(
      extraStatus(
        obj({
          scheduler: { slurm_state: 'RUNNING', pending_reason: '  ', slurm_nodes: ['a'] },
          target: { scheduler: { slurm_state: 'RUNNING', pending_note: 'x' } },
        }),
      ),
    ).toBe('slurm state: RUNNING, pending note: x');
  });
});

describe('targets', () => {
  const target = (over: Partial<Parameters<typeof targetSummary>[0]> = {}) => ({
    host: 'local',
    scheduler: 'direct',
    env: 'venv',
    ...over,
  });
  it('summarises host, scheduler and environment, leaving blanks out', () => {
    expect(targetSummary(target())).toBe('local, direct, venv');
    expect(targetSummary(target({ scheduler: ' ', env: '' }))).toBe('local');
    expect(isLocalTarget(target())).toBe(true);
    expect(isLocalTarget(target({ host: 'gpu-box' }))).toBe(false);
  });

  it('preselects the default when it is valid, else the first valid one', () => {
    const base = {
      implicit: false,
      isDefault: false,
      host: 'h',
      scheduler: 's',
      env: 'e',
      problems: [],
    };
    const list = {
      default: 'b',
      targets: [
        { ...base, name: 'a', valid: true },
        { ...base, name: 'b', valid: false },
        { ...base, name: 'c', valid: true },
      ],
    };
    expect(preselectedTarget(list)?.name).toBe('a');
    expect(preselectedTarget({ ...list, default: 'c' })?.name).toBe('c');
    expect(
      preselectedTarget({ ...list, targets: [{ ...base, name: 'x', valid: false }] }),
    ).toBeUndefined();
  });
});

describe('the last JSON line (RUN-21)', () => {
  it('takes the last non-blank line when it is a JSON object', () => {
    expect(lastJsonLine('log line\n{"a": 1}\n\n  \n')).toEqual({ a: 1 });
    expect(lastJsonLine('{"a": 1}\r\nlog line\r\n')).toBeNull();
    expect(lastJsonLine('{"a": 1}\r\n{"b": 2}\r\n')).toEqual({ b: 2 });
    expect(lastJsonLine('   {"c": 3}   ')).toEqual({ c: 3 });
  });

  it('is null for text, arrays, truncated JSON and nothing at all', () => {
    expect(lastJsonLine('')).toBeNull();
    expect(lastJsonLine('\n \n')).toBeNull();
    expect(lastJsonLine('Traceback (most recent call last): not json')).toBeNull();
    expect(lastJsonLine('[1, 2]')).toBeNull();
    expect(lastJsonLine('{"a": ')).toBeNull();
  });
});
