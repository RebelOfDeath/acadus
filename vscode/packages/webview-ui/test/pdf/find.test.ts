import { describe, expect, it } from 'vitest';
import { findInPage, stepMatch } from '../../src/pdf/model/find';

describe('find in a page', () => {
  it('finds a word inside one item, ignoring case by default', () => {
    const m = findInPage(3, ['Results of the', ' experiment'], 'RESULTS', false);
    expect(m).toEqual([{ page: 3, itemStart: 0, itemEnd: 0, start: 0, end: 7 }]);
  });

  it('finds a match that spans items', () => {
    const m = findInPage(1, ['accur', 'acy is high'], 'accuracy', false);
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ itemStart: 0, itemEnd: 1 });
  });

  it('respects the case option', () => {
    expect(findInPage(1, ['Iris iris'], 'iris', true)).toHaveLength(1);
    expect(findInPage(1, ['Iris iris'], 'iris', false)).toHaveLength(2);
  });

  it('treats runs of whitespace as one space', () => {
    expect(findInPage(1, ['mean  accuracy', '  \tis'], 'mean accuracy', false)).toHaveLength(1);
    expect(findInPage(1, ['a   b'], 'a    b', false)).toHaveLength(1);
  });

  it('finds every occurrence without overlapping', () => {
    expect(findInPage(1, ['aaaa'], 'aa', false)).toHaveLength(2);
  });

  it('returns nothing for an empty query, empty page or no match', () => {
    expect(findInPage(1, ['text'], '', false)).toEqual([]);
    expect(findInPage(1, ['text'], '   ', false)).toEqual([]);
    expect(findInPage(1, [], 'x', false)).toEqual([]);
    expect(findInPage(1, ['text'], 'zzz', false)).toEqual([]);
  });

  it('handles regular expression characters in the query literally', () => {
    expect(findInPage(1, ['p < 0.05 (n=3)'], '(n=3)', false)).toHaveLength(1);
    expect(findInPage(1, ['a.b axb'], 'a.b', false)).toHaveLength(1);
  });

  it('handles unicode text', () => {
    expect(findInPage(1, ['Größe der Stichprobe'], 'größe', false)).toHaveLength(1);
  });
});

describe('match stepping', () => {
  it('wraps in both directions', () => {
    expect(stepMatch(3, 2, 1)).toBe(0);
    expect(stepMatch(3, 0, -1)).toBe(2);
    expect(stepMatch(3, undefined, 1)).toBe(0);
    expect(stepMatch(3, undefined, -1)).toBe(2);
    expect(stepMatch(0, undefined, 1)).toBeUndefined();
  });
});
