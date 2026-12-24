import { describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  Range: class {
    readonly start: { line: number; character: number };
    readonly end: { line: number; character: number };
    constructor(a: number, b: number, c: number, d: number) {
      this.start = { line: a, character: b };
      this.end = { line: c, character: d };
    }
  },
}));

vi.mock('vscode', () => fake);

const { shiftRange } = await import('../../../src/comments/shift');

/** A range `[line, character, line, character]` after one edit. */
function moved(replaced: [number, number, number, number], text: string): number[] {
  const range = shiftRange(new fake.Range(2, 4, 2, 9) as never, [
    { range: new fake.Range(...replaced), text } as never,
  ]);
  return [range.start.line, range.start.character, range.end.line, range.end.character];
}

describe('a thread while its file is typed in', () => {
  it('is pushed along by what is put in before it, and keeps what is put in behind it outside', () => {
    expect(moved([2, 0, 2, 0], 'ab')).toEqual([2, 6, 2, 11]);
    expect(moved([2, 4, 2, 4], 'ab')).toEqual([2, 6, 2, 11]);
    expect(moved([2, 9, 2, 9], 'ab')).toEqual([2, 4, 2, 9]);
    expect(moved([0, 0, 0, 0], 'a\nb\n')).toEqual([4, 4, 4, 9]);
    expect(moved([2, 0, 2, 0], 'a\r\nb')).toEqual([3, 5, 3, 10]);
    expect(moved([1, 0, 2, 0], '')).toEqual([1, 4, 1, 9]);
  });

  it('grows and shrinks with what is typed inside it', () => {
    expect(moved([2, 6, 2, 6], 'xx')).toEqual([2, 4, 2, 11]);
    expect(moved([2, 5, 2, 7], '')).toEqual([2, 4, 2, 7]);
    expect(moved([2, 6, 2, 9], 'long')).toEqual([2, 4, 2, 10]);
    expect(moved([2, 0, 3, 0], '')).toEqual([2, 0, 2, 0]);
  });
});
