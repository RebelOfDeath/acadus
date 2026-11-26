import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { dropNullKeys, formatIssuePath, safeParse } from '../../src/schemas';

describe('safeParse', () => {
  const schema = z.object({ a: z.object({ list: z.array(z.object({ n: z.number() })) }) });

  it('returns the value', () => {
    expect(safeParse(schema, { a: { list: [{ n: 1 }] } })).toEqual({
      ok: true,
      value: { a: { list: [{ n: 1 }] } },
    });
  });

  it('names the path of every problem, with array indices in brackets', () => {
    const outcome = safeParse(schema, { a: { list: [{ n: 1 }, { n: 'x' }, {}] } });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.issues).toHaveLength(2);
      expect(outcome.issues[0]).toMatch(/^a\.list\[1\]\.n: /);
      expect(outcome.issues[1]).toMatch(/^a\.list\[2\]\.n: /);
    }
  });

  it('reports the root as (root)', () => {
    const outcome = safeParse(schema, 5);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.issues[0]).toMatch(/^\(root\): /);
    expect(formatIssuePath([])).toBe('(root)');
  });

  it('reports the closest branch of a failed union, not a bare "Invalid input"', () => {
    const union = z.union([
      z.object({ kind: z.literal('a'), x: z.string() }),
      z.object({ kind: z.literal('b') }),
    ]);
    const outcome = safeParse(z.object({ items: z.array(union) }), {
      items: [{ kind: 'a', x: 1 }],
    });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.issues).toHaveLength(1);
      expect(outcome.issues[0]).toMatch(/^items\[0\]\.x: /);
    }
  });
});

describe('dropNullKeys', () => {
  it('removes top-level nulls only and keeps listed keys', () => {
    expect(dropNullKeys({ a: null, b: { c: null }, timestamp: null, d: 0 }, ['timestamp'])).toEqual(
      {
        b: { c: null },
        timestamp: null,
        d: 0,
      },
    );
  });
  it('leaves non-objects alone', () => {
    expect(dropNullKeys([1, null])).toEqual([1, null]);
    expect(dropNullKeys('x')).toBe('x');
    expect(dropNullKeys(null)).toBe(null);
  });
});
