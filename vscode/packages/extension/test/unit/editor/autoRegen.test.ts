import { describe, expect, it } from 'vitest';
import { createTestWorkspace } from '@acadus/core/testing';
import {
  type AutoRegenFacts,
  maxSecondsOf,
  producersToRegenerate,
} from '../../../src/editor/autoRegen';

function facts(options: {
  dependents: Record<string, string[]>;
  stale: string[];
  duration: Record<string, number>;
}): AutoRegenFacts {
  return {
    dependentsOf: (path) => new Set(options.dependents[path] ?? []),
    isStale: (id) => Promise.resolve(options.stale.includes(id)),
    lastRunDurationMs: (id) => Promise.resolve(options.duration[id] ?? Number.MAX_SAFE_INTEGER),
    order: (ids) => [...ids].sort(),
  };
}

describe('producersToRegenerate (RUN-46, XC-72)', () => {
  it('runs a stale producer whose last run took 3 s with the default 30 s limit', async () => {
    const result = await producersToRegenerate(
      ['scripts/train.py'],
      30,
      facts({
        dependents: { 'scripts/train.py': ['train'] },
        stale: ['train'],
        duration: { train: 3000 },
      }),
    );
    expect(result).toEqual(['train']);
  });

  it('does not run a producer whose last run took 60 s', async () => {
    const result = await producersToRegenerate(
      ['scripts/train.py'],
      30,
      facts({
        dependents: { 'scripts/train.py': ['train'] },
        stale: ['train'],
        duration: { train: 60_000 },
      }),
    );
    expect(result).toEqual([]);
  });

  it('counts a producer with no finished run as slow', async () => {
    const result = await producersToRegenerate(
      ['a'],
      300,
      facts({ dependents: { a: ['p'] }, stale: ['p'], duration: {} }),
    );
    expect(result).toEqual([]);
  });

  it('takes a run of exactly the limit and skips fresh producers and files nobody reads', async () => {
    const f = facts({
      dependents: { a: ['edge', 'fresh'], 'notes.md': [] },
      stale: ['edge'],
      duration: { edge: 30_000, fresh: 1 },
    });
    expect(await producersToRegenerate(['a', 'notes.md'], 30, f)).toEqual(['edge']);
    expect(await producersToRegenerate(['notes.md'], 30, f)).toEqual([]);
  });

  it('asks about each producer once however many saved files reach it, in the order given', async () => {
    let asked = 0;
    const base = facts({
      dependents: { a: ['q', 'p'], b: ['p'] },
      stale: ['p', 'q'],
      duration: { p: 1, q: 1 },
    });
    const result = await producersToRegenerate(['a', 'b'], 30, {
      ...base,
      isStale: (id) => {
        asked += 1;
        return base.isStale(id);
      },
    });
    expect(result).toEqual(['p', 'q']);
    expect(asked).toBe(2);
  });
});

describe('maxSecondsOf', () => {
  it('reads the setting within 1 to 300', () => {
    const { workspace, platform } = createTestWorkspace();
    expect(maxSecondsOf(workspace)).toBe(30);
    platform.settings.setRaw('acadus.autoRegen.maxSeconds', 0, 'user');
    expect(maxSecondsOf(workspace)).toBeGreaterThanOrEqual(1);
    platform.settings.setRaw('acadus.autoRegen.maxSeconds', 100_000, 'user');
    expect(maxSecondsOf(workspace)).toBeLessThanOrEqual(300);
  });
});
