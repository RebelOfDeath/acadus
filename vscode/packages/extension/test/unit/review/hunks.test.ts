import { describe, expect, it } from 'vitest';
import {
  applyAll,
  applyHunks,
  diffTexts,
  lineTerminator,
  lineText,
  looksBinary,
  MAX_EDIT_DISTANCE,
  splitLines,
} from '../../../src/review/hunks';

function acceptOnly(count: number, ...indexes: number[]): boolean[] {
  return Array.from({ length: count }, (_, i) => indexes.includes(i));
}

/** Reference: length of the longest common subsequence of two arrays. */
function lcs(a: readonly string[], b: readonly string[]): number {
  const table: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0),
  );
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      table[i]![j] =
        a[i - 1] === b[j - 1]
          ? table[i - 1]![j - 1]! + 1
          : Math.max(table[i - 1]![j]!, table[i]![j - 1]!);
    }
  }
  return table[a.length]![b.length]!;
}

/** A small deterministic random generator so failures reproduce. */
function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

describe('splitLines', () => {
  it('keeps every terminator so the lines join back to the text', () => {
    const text = 'a\nb\r\nc\rd';
    expect(splitLines(text)).toEqual(['a\n', 'b\r\n', 'c\r', 'd']);
    expect(splitLines(text).join('')).toBe(text);
  });

  it('gives no lines for an empty text and one empty line for a lone newline', () => {
    expect(splitLines('')).toEqual([]);
    expect(splitLines('\n')).toEqual(['\n']);
    expect(splitLines('\n\n')).toEqual(['\n', '\n']);
  });

  it('does not add a line for a trailing newline', () => {
    expect(splitLines('a\n')).toEqual(['a\n']);
    expect(splitLines('a')).toEqual(['a']);
  });

  it('treats CRLF as one terminator and a lone CR as another', () => {
    expect(splitLines('a\r\n\r\nb')).toEqual(['a\r\n', '\r\n', 'b']);
    expect(splitLines('\r\r\n')).toEqual(['\r', '\r\n']);
  });

  it('reads terminator and text of a line', () => {
    expect(lineTerminator('a\r\n')).toBe('\r\n');
    expect(lineTerminator('a\n')).toBe('\n');
    expect(lineTerminator('a\r')).toBe('\r');
    expect(lineTerminator('a')).toBe('');
    expect(lineText('abc\r\n')).toBe('abc');
    expect(lineText('abc')).toBe('abc');
  });

  it('handles unicode text, including characters outside the BMP and combining marks', () => {
    const text = 'naïve café\n日本語\n😀 emoji\né\n';
    expect(splitLines(text)).toHaveLength(4);
    expect(splitLines(text).join('')).toBe(text);
  });
});

describe('looksBinary', () => {
  it('flags a NUL and nothing else', () => {
    expect(looksBinary('PK\u0000\u0003')).toBe(true);
    expect(looksBinary('plain text\n')).toBe(false);
    expect(looksBinary('')).toBe(false);
    expect(looksBinary('\u0001\u0002')).toBe(false);
  });
});

describe('diffTexts', () => {
  it('finds no hunk in identical texts, including empty ones', () => {
    expect(diffTexts('a\nb\n', 'a\nb\n').hunks).toEqual([]);
    expect(diffTexts('', '').hunks).toEqual([]);
  });

  it('turns an empty text into one inserted hunk and back into one removed hunk', () => {
    const insert = diffTexts('', 'a\nb\n');
    expect(insert.hunks).toEqual([
      { index: 0, currentStart: 0, currentCount: 0, incomingStart: 0, incomingCount: 2 },
    ]);
    const remove = diffTexts('a\nb\n', '');
    expect(remove.hunks).toEqual([
      { index: 0, currentStart: 0, currentCount: 2, incomingStart: 0, incomingCount: 0 },
    ]);
  });

  it('reports a single replaced line', () => {
    const diff = diffTexts('a\nb\nc\n', 'a\nB\nc\n');
    expect(diff.hunks).toEqual([
      { index: 0, currentStart: 1, currentCount: 1, incomingStart: 1, incomingCount: 1 },
    ]);
  });

  it('separates two changes by an unchanged line and numbers them in order', () => {
    const diff = diffTexts('a\nb\nc\nd\ne\n', 'A\nb\nc\nd\nE\n');
    expect(diff.hunks.map((h) => [h.index, h.currentStart, h.currentCount])).toEqual([
      [0, 0, 1],
      [1, 4, 1],
    ]);
  });

  it('merges adjacent changed lines into one hunk', () => {
    const diff = diffTexts('a\nb\nc\nd\n', 'a\nX\nY\nd\n');
    expect(diff.hunks).toHaveLength(1);
    expect(diff.hunks[0]).toMatchObject({
      currentStart: 1,
      currentCount: 2,
      incomingStart: 1,
      incomingCount: 2,
    });
  });

  it('counts a line that differs only in its terminator as a change', () => {
    const diff = diffTexts('a\r\nb\r\n', 'a\nb\n');
    expect(diff.hunks).toHaveLength(1);
    expect(diff.hunks[0]).toMatchObject({ currentCount: 2, incomingCount: 2 });
  });

  it('counts a missing trailing newline on the last line as a change of that line only', () => {
    const diff = diffTexts('a\nb', 'a\nb\n');
    expect(diff.hunks).toEqual([
      { index: 0, currentStart: 1, currentCount: 1, incomingStart: 1, incomingCount: 1 },
    ]);
  });

  it('is a minimal edit script on random inputs', () => {
    const random = rng(42);
    const alphabet = ['a', 'b', 'c', 'd', 'e'];
    for (let round = 0; round < 300; round++) {
      const a = Array.from(
        { length: Math.floor(random() * 14) },
        () => alphabet[Math.floor(random() * 5)]! + '\n',
      );
      const b = Array.from(
        { length: Math.floor(random() * 14) },
        () => alphabet[Math.floor(random() * 5)]! + '\n',
      );
      const diff = diffTexts(a.join(''), b.join(''));
      const edits = diff.hunks.reduce((sum, h) => sum + h.currentCount + h.incomingCount, 0);
      expect(edits).toBe(a.length + b.length - 2 * lcs(a, b));
    }
  });

  it('keeps hunks ordered, non-empty and separated by at least one unchanged line', () => {
    const random = rng(7);
    for (let round = 0; round < 200; round++) {
      const a = Array.from(
        { length: Math.floor(random() * 30) },
        () => String(Math.floor(random() * 6)) + '\n',
      );
      const b = Array.from(
        { length: Math.floor(random() * 30) },
        () => String(Math.floor(random() * 6)) + '\n',
      );
      const { hunks } = diffTexts(a.join(''), b.join(''));
      hunks.forEach((hunk, i) => {
        expect(hunk.index).toBe(i);
        expect(hunk.currentCount + hunk.incomingCount).toBeGreaterThan(0);
        const previous = hunks[i - 1];
        if (previous) {
          expect(hunk.currentStart).toBeGreaterThan(previous.currentStart + previous.currentCount);
          expect(hunk.incomingStart).toBeGreaterThan(
            previous.incomingStart + previous.incomingCount,
          );
        }
      });
    }
  });
});

describe('applyHunks', () => {
  it('gives the current text when nothing is accepted and the incoming text when everything is', () => {
    const current = 'a\nb\nc\nd\ne\n';
    const incoming = 'A\nb\nc\nX\nY\ne\n';
    const diff = diffTexts(current, incoming);
    expect(applyHunks(diff, [])).toBe(current);
    expect(applyHunks(diff, acceptOnly(diff.hunks.length))).toBe(current);
    expect(
      applyHunks(
        diff,
        diff.hunks.map(() => true),
      ),
    ).toBe(incoming);
    expect(applyAll(diff, true)).toBe(incoming);
    expect(applyAll(diff, false)).toBe(current);
  });

  it('applies only the accepted hunk of two', () => {
    const diff = diffTexts('one\ntwo\nthree\nfour\nfive\n', 'ONE\ntwo\nthree\nfour\nFIVE\n');
    expect(diff.hunks).toHaveLength(2);
    expect(applyHunks(diff, acceptOnly(2, 0))).toBe('ONE\ntwo\nthree\nfour\nfive\n');
    expect(applyHunks(diff, acceptOnly(2, 1))).toBe('one\ntwo\nthree\nfour\nFIVE\n');
  });

  it('applies a pure insertion and a pure deletion independently', () => {
    const diff = diffTexts('a\nb\nc\nd\ne\nf\n', 'a\nNEW\nb\nc\nd\nf\n');
    expect(diff.hunks).toHaveLength(2);
    expect(applyHunks(diff, acceptOnly(2, 0))).toBe('a\nNEW\nb\nc\nd\ne\nf\n');
    expect(applyHunks(diff, acceptOnly(2, 1))).toBe('a\nb\nc\nd\nf\n');
  });

  it('handles adjacent hunks that the diff merged, as one unit', () => {
    const diff = diffTexts('a\nb\nc\n', 'a\nB\nC\n');
    expect(diff.hunks).toHaveLength(1);
    expect(applyHunks(diff, [true])).toBe('a\nB\nC\n');
    expect(applyHunks(diff, [false])).toBe('a\nb\nc\n');
  });

  it('handles hunks separated by exactly one unchanged line', () => {
    const diff = diffTexts('a\nb\nc\n', 'A\nb\nC\n');
    expect(diff.hunks).toHaveLength(2);
    expect(applyHunks(diff, acceptOnly(2, 1))).toBe('a\nb\nC\n');
    expect(applyHunks(diff, acceptOnly(2, 0))).toBe('A\nb\nc\n');
  });

  it('adds a trailing newline only when the hunk that holds it is accepted', () => {
    const diff = diffTexts('a\nb', 'a\nb\n');
    expect(applyHunks(diff, [false])).toBe('a\nb');
    expect(applyHunks(diff, [true])).toBe('a\nb\n');
  });

  it('removes a trailing newline only when its hunk is accepted', () => {
    const diff = diffTexts('a\nb\n', 'a\nb');
    expect(applyHunks(diff, [false])).toBe('a\nb\n');
    expect(applyHunks(diff, [true])).toBe('a\nb');
  });

  it('keeps a last line without newline intact when another hunk is accepted', () => {
    const diff = diffTexts('x\nm\nend', 'X\nm\nend');
    expect(applyHunks(diff, [true])).toBe('X\nm\nend');
  });

  it('appends a new last line to a text that has no trailing newline', () => {
    const diff = diffTexts('a\nb', 'a\nb\nc');
    expect(diff.hunks).toHaveLength(1);
    expect(applyHunks(diff, [true])).toBe('a\nb\nc');
    expect(applyHunks(diff, [false])).toBe('a\nb');
  });

  it('keeps CRLF lines of rejected hunks and takes LF lines of accepted ones', () => {
    const diff = diffTexts('a\r\nb\r\nc\r\nd\r\n', 'a\r\nB\nc\r\nD\n');
    expect(diff.hunks).toHaveLength(2);
    expect(applyHunks(diff, acceptOnly(2, 0))).toBe('a\r\nB\nc\r\nd\r\n');
    expect(applyHunks(diff, acceptOnly(2, 1))).toBe('a\r\nb\r\nc\r\nD\n');
  });

  it('converts a whole CRLF text to LF only when the hunk is accepted', () => {
    const diff = diffTexts('a\r\nb\r\n', 'a\nb\n');
    expect(applyHunks(diff, [true])).toBe('a\nb\n');
    expect(applyHunks(diff, [false])).toBe('a\r\nb\r\n');
  });

  it('fills an empty file from the incoming text and empties a file again', () => {
    expect(applyHunks(diffTexts('', 'x\ny\n'), [true])).toBe('x\ny\n');
    expect(applyHunks(diffTexts('', 'x\ny\n'), [false])).toBe('');
    expect(applyHunks(diffTexts('x\ny\n', ''), [true])).toBe('');
    expect(applyHunks(diffTexts('x\ny\n', ''), [false])).toBe('x\ny\n');
  });

  it('treats a file of one empty line differently from an empty file', () => {
    const diff = diffTexts('', '\n');
    expect(diff.hunks).toHaveLength(1);
    expect(applyHunks(diff, [true])).toBe('\n');
  });

  it('works on unicode lines', () => {
    const current = 'α\nβ\n日本語\n😀\n';
    const incoming = 'α\nβ2\n日本語\n😀😀\n';
    const diff = diffTexts(current, incoming);
    expect(diff.hunks).toHaveLength(2);
    expect(applyHunks(diff, acceptOnly(2, 1))).toBe('α\nβ\n日本語\n😀😀\n');
  });

  it('reproduces the incoming text for all-accepted and the current text for none, on random inputs with mixed endings', () => {
    const random = rng(99);
    const pieces = ['a', 'b', 'c', 'dd', ''];
    const endings = ['\n', '\r\n', '\r', ''];
    const randomText = (): string => {
      const lines = Math.floor(random() * 12);
      let text = '';
      for (let i = 0; i < lines; i++) {
        const last = i === lines - 1;
        text +=
          pieces[Math.floor(random() * pieces.length)]! +
          (last ? endings[Math.floor(random() * 4)]! : endings[Math.floor(random() * 3)]!);
      }
      return text;
    };
    for (let round = 0; round < 500; round++) {
      const current = randomText();
      const incoming = randomText();
      const diff = diffTexts(current, incoming);
      expect(
        applyHunks(
          diff,
          diff.hunks.map(() => true),
        ),
      ).toBe(incoming);
      expect(
        applyHunks(
          diff,
          diff.hunks.map(() => false),
        ),
      ).toBe(current);
      // Any selection starts and ends with text from one of the two sides and has the right line count.
      const mask = diff.hunks.map(() => random() < 0.5);
      const result = applyHunks(diff, mask);
      const expectedLines =
        diff.currentLines.length +
        diff.hunks.reduce(
          (sum, h) => sum + (mask[h.index] ? h.incomingCount - h.currentCount : 0),
          0,
        );
      expect(splitLines(result)).toHaveLength(expectedLines);
    }
  });

  it('applies each accepted hunk independently of the others', () => {
    const random = rng(5);
    for (let round = 0; round < 100; round++) {
      const current = Array.from({ length: 20 }, (_, i) => `line ${i}\n`);
      const incoming = current.map((line) => (random() < 0.3 ? line.toUpperCase() : line));
      const diff = diffTexts(current.join(''), incoming.join(''));
      for (const hunk of diff.hunks) {
        const result = splitLines(applyHunks(diff, acceptOnly(diff.hunks.length, hunk.index)));
        for (let i = 0; i < 20; i++) {
          const inHunk = i >= hunk.currentStart && i < hunk.currentStart + hunk.currentCount;
          expect(result[i]).toBe(inHunk ? incoming[i] : current[i]);
        }
      }
    }
  });
});

describe('large inputs', () => {
  it('diffs two 100000-line files that differ in a few places quickly', () => {
    const lines = Array.from({ length: 100_000 }, (_, i) => `row ${i}\n`);
    const changed = [...lines];
    changed[10] = 'changed 10\n';
    changed[50_000] = 'changed 50000\n';
    changed.splice(99_990, 1);
    const started = performance.now();
    const diff = diffTexts(lines.join(''), changed.join(''));
    const elapsed = performance.now() - started;
    expect(diff.coarse).toBe(false);
    expect(diff.hunks).toHaveLength(3);
    expect(
      applyHunks(
        diff,
        diff.hunks.map(() => true),
      ),
    ).toBe(changed.join(''));
    expect(elapsed).toBeLessThan(2000);
  });

  it('applies a selection to a file with 400000 lines without overflowing the stack', () => {
    const lines = Array.from({ length: 400_000 }, (_, i) => `r${i}\n`);
    const changed = lines.map((line, i) => (i % 100_000 === 7 ? 'X\n' : line));
    const diff = diffTexts(lines.join(''), changed.join(''));
    expect(diff.hunks).toHaveLength(4);
    expect(
      applyHunks(
        diff,
        diff.hunks.map(() => true),
      ),
    ).toBe(changed.join(''));
  });

  it('falls back to one coarse hunk when the edit distance is too large, and still applies correctly', () => {
    const a = Array.from({ length: MAX_EDIT_DISTANCE + 500 }, (_, i) => `a${i}\n`).join('');
    const b = Array.from({ length: MAX_EDIT_DISTANCE + 500 }, (_, i) => `b${i}\n`).join('');
    const diff = diffTexts(a, b);
    expect(diff.coarse).toBe(true);
    expect(diff.hunks).toHaveLength(1);
    expect(applyHunks(diff, [true])).toBe(b);
    expect(applyHunks(diff, [false])).toBe(a);
  });

  it('keeps the common prefix and suffix out of a coarse hunk', () => {
    const middleA = Array.from({ length: 3000 }, (_, i) => `a${i}\n`).join('');
    const middleB = Array.from({ length: 3000 }, (_, i) => `b${i}\n`).join('');
    const diff = diffTexts(`head\n${middleA}tail\n`, `head\n${middleB}tail\n`);
    expect(diff.coarse).toBe(true);
    expect(diff.hunks[0]).toMatchObject({
      currentStart: 1,
      currentCount: 3000,
      incomingStart: 1,
      incomingCount: 3000,
    });
  });
});
