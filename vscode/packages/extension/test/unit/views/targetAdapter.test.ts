import { describe, expect, it } from 'vitest';
import type { ExpTarget } from '@acadus/core';
import { toCheckResult, toTargetList } from '../../../src/views/targetAdapter';

const target = (name: string, over: Partial<ExpTarget> = {}): ExpTarget => ({
  name,
  valid: true,
  isDefault: false,
  host: 'local',
  scheduler: 'direct',
  env: 'venv',
  problems: [],
  implicit: false,
  ...over,
});

describe('target adapter', () => {
  it('describes a target by the parts it is made of, skipping blank ones', () => {
    const list = toTargetList({
      targets: [target('a', { host: 'cluster', scheduler: 'slurm', env: '' })],
      default: null,
      problems: [],
    });
    expect(list.targets[0]).toMatchObject({ name: 'a', summary: 'cluster, slurm', valid: true });
  });

  it('preselects the default target, else the first valid one, else none', () => {
    const targets = [
      target('bad', { valid: false }),
      target('x'),
      target('d', { isDefault: true }),
    ];
    expect(toTargetList({ targets, default: 'd', problems: [] }).preselected?.name).toBe('d');
    expect(
      toTargetList({ targets: targets.slice(0, 2), default: null, problems: [] }).preselected?.name,
    ).toBe('x');
    expect(
      toTargetList({ targets: [target('bad', { valid: false })], default: null, problems: [] })
        .preselected,
    ).toBeUndefined();
  });

  it('carries the error of the list, as null when there is none', () => {
    expect(
      toTargetList({
        targets: [],
        default: null,
        problems: [],
        error: 'acadus-exp is not installed.',
      }).error,
    ).toBe('acadus-exp is not installed.');
    expect(toTargetList({ targets: [], default: null, problems: [] }).error).toBeNull();
  });

  it('says a check is ok only without an error and without failures', () => {
    const base = {
      target: 't',
      checks: [{ check: 'ssh', status: 'ok', message: 'fine' }],
      warnings: 0,
    };
    expect(toCheckResult({ ...base, failed: 0 })).toMatchObject({ ok: true, error: null });
    expect(toCheckResult({ ...base, failed: 2 })).toMatchObject({ ok: false, failed: 2 });
    expect(toCheckResult({ ...base, failed: 0, error: 'no such target' })).toMatchObject({
      ok: false,
      error: 'no such target',
    });
  });
});
