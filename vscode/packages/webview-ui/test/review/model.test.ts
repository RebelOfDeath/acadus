import { describe, expect, it } from 'vitest';
import { changedSpans, pairLines, similarity } from '../../src/review/intraline';
import {
  cursors,
  expandChangeBlock,
  expandHidden,
  fileCounts,
  moveCursor,
  splitPath,
  totalCounts,
  withAll,
  withFile,
  withHunk,
  withStop,
} from '../../src/review/model';
import type { FileState, ReviewFileView } from '../../src/review/protocol';

function view(id: number, kind: ReviewFileView['kind'], hunkCount = 0): ReviewFileView {
  return {
    id,
    path: `f${id}.tex`,
    kind,
    prefix: '',
    currentLineCount: 0,
    incomingLineCount: 0,
    hunkCount,
    coarse: false,
    blocks: [],
  };
}

const files = [
  view(0, 'modified', 2),
  view(1, 'identical'),
  view(2, 'added'),
  view(3, 'binary'),
  view(4, 'modified', 1),
];
const empty: FileState[] = [
  { hunks: [false, false], whole: false },
  { hunks: [], whole: false },
  { hunks: [], whole: false },
  { hunks: [], whole: false },
  { hunks: [false], whole: false },
];

describe('changedSpans', () => {
  it('returns nothing for equal lines', () => {
    expect(changedSpans('abc', 'abc')).toBeUndefined();
  });

  it('marks what is left between the common start and end', () => {
    expect(changedSpans('the quick fox', 'the slow fox')).toEqual({
      a: { from: 4, to: 9 },
      b: { from: 4, to: 8 },
    });
  });

  it('marks an insertion as an empty range on the old side', () => {
    expect(changedSpans('ab', 'aXb')).toEqual({ a: { from: 1, to: 1 }, b: { from: 1, to: 2 } });
  });

  it('does not split a surrogate pair', () => {
    const spans = changedSpans('a😀b', 'a😁b');
    expect(spans?.a).toEqual({ from: 1, to: 3 });
    expect(spans?.b).toEqual({ from: 1, to: 3 });
  });

  it('handles empty strings', () => {
    expect(changedSpans('', 'abc')).toEqual({ a: { from: 0, to: 0 }, b: { from: 0, to: 3 } });
    expect(changedSpans('abc', '')).toEqual({ a: { from: 0, to: 3 }, b: { from: 0, to: 0 } });
  });
});

describe('similarity and pairLines', () => {
  it('is 1 for equal lines and low for unrelated ones', () => {
    expect(similarity('abc', 'abc')).toBe(1);
    expect(similarity('', '')).toBe(1);
    expect(similarity('abcdef', 'uvwxyz')).toBe(0);
  });

  it('pairs sides of equal length by position and skips equal lines', () => {
    const pairs = pairLines([{ t: 'a' }, { t: 'same' }], [{ t: 'b' }, { t: 'same' }]);
    expect(pairs).toEqual([[0, 0]]);
  });

  it('pairs unequal sides only when the lines look like edits of each other', () => {
    const pairs = pairLines(
      [{ t: 'We train the model for ten epochs.' }, { t: 'zzz' }],
      [{ t: 'We train the model for twenty epochs.' }, { t: 'one' }, { t: 'two' }],
    );
    expect(pairs).toEqual([[0, 0]]);
  });
});

describe('navigation', () => {
  it('stops at every hunk of modified files and at added and removed files, not at identical or binary ones', () => {
    expect(cursors(files)).toEqual([
      { file: 0, hunk: 0 },
      { file: 0, hunk: 1 },
      { file: 2, hunk: 0 },
      { file: 4, hunk: 0 },
    ]);
  });

  it('moves forward and back, wrapping at the ends', () => {
    expect(moveCursor(files, undefined, 1)).toEqual({ file: 0, hunk: 0 });
    expect(moveCursor(files, undefined, -1)).toEqual({ file: 4, hunk: 0 });
    expect(moveCursor(files, { file: 0, hunk: 1 }, 1)).toEqual({ file: 2, hunk: 0 });
    expect(moveCursor(files, { file: 4, hunk: 0 }, 1)).toEqual({ file: 0, hunk: 0 });
    expect(moveCursor(files, { file: 0, hunk: 0 }, -1)).toEqual({ file: 4, hunk: 0 });
  });

  it('moves on from a file without stops', () => {
    expect(moveCursor(files, { file: 1, hunk: 0 }, 1)).toEqual({ file: 2, hunk: 0 });
    expect(moveCursor(files, { file: 3, hunk: 0 }, -1)).toEqual({ file: 2, hunk: 0 });
  });

  it('has nowhere to go when no file can be reviewed', () => {
    expect(moveCursor([view(0, 'identical')], undefined, 1)).toBeUndefined();
    expect(moveCursor([], undefined, -1)).toBeUndefined();
  });
});

describe('state changes', () => {
  it('sets one hunk without touching the input', () => {
    const next = withHunk(empty, 0, 1, true);
    expect(next[0]?.hunks).toEqual([false, true]);
    expect(empty[0]?.hunks).toEqual([false, false]);
    expect(withHunk(empty, 0, 5, true)).toEqual(empty);
  });

  it('sets a stop: a hunk or a whole file', () => {
    expect(withStop(files, empty, { file: 4, hunk: 0 }, true)[4]?.hunks).toEqual([true]);
    expect(withStop(files, empty, { file: 2, hunk: 0 }, true)[2]?.whole).toBe(true);
    expect(withStop(files, empty, { file: 1, hunk: 0 }, true)).toEqual(empty);
  });

  it('accepts and rejects a whole file and everything', () => {
    expect(withFile(files, empty, 0, true)[0]?.hunks).toEqual([true, true]);
    const all = withAll(files, empty, true);
    expect(all.map((s) => [s.hunks, s.whole])).toEqual([
      [[true, true], false],
      [[], false],
      [[], true],
      [[], false],
      [[true], false],
    ]);
    expect(withAll(files, all, false)).toEqual(empty);
  });

  it('counts per file and in total', () => {
    const state = withFile(files, empty, 0, true);
    expect(fileCounts(files[0]!, state[0])).toEqual({ accepted: 2, total: 2 });
    expect(fileCounts(files[2]!, state[2])).toEqual({ accepted: 0, total: 1 });
    expect(fileCounts(files[1]!, state[1])).toEqual({ accepted: 0, total: 0 });
    expect(totalCounts(files, state)).toEqual({ accepted: 2, total: 4 });
  });
});

describe('expansion', () => {
  const file: ReviewFileView = {
    ...view(0, 'modified', 1),
    blocks: [
      { kind: 'hidden', currentStart: 1, incomingStart: 1, count: 10 },
      {
        kind: 'change',
        hunk: 0,
        currentStart: 11,
        incomingStart: 11,
        current: [{ t: 'a' }],
        incoming: [{ t: 'b' }],
        moreCurrent: 3,
        moreIncoming: 0,
        eolOnly: false,
      },
    ],
  };

  it('replaces a hidden run by its lines and keeps the rest hidden', () => {
    const next = expandHidden(file, 1, [{ t: 'x' }, { t: 'y' }], 8);
    expect(next.blocks.map((b) => b.kind)).toEqual(['equal', 'hidden', 'change']);
    expect(next.blocks[1]).toMatchObject({ currentStart: 3, incomingStart: 3, count: 8 });
  });

  it('removes the hidden block when nothing remains', () => {
    const next = expandHidden(file, 1, [{ t: 'x' }], 0);
    expect(next.blocks.map((b) => b.kind)).toEqual(['equal', 'change']);
  });

  it('replaces a partial hunk by the whole hunk', () => {
    const next = expandChangeBlock(file, 0, [{ t: 'a' }, { t: 'b' }], [{ t: 'c' }]);
    expect(next.blocks[1]).toMatchObject({
      moreCurrent: 0,
      moreIncoming: 0,
      current: [{ t: 'a' }, { t: 'b' }],
    });
  });
});

describe('splitPath', () => {
  it('splits folder and name', () => {
    expect(splitPath('paper/sections/intro.tex')).toEqual({
      dir: 'paper/sections/',
      name: 'intro.tex',
    });
    expect(splitPath('main.tex')).toEqual({ dir: '', name: 'main.tex' });
  });
});
