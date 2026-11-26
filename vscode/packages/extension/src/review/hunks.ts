// Line-level diff and hunk application for the review editor. Pure: no editor API, no Node API.
//
// A text is split into lines that keep their terminator ("a\n", "b\r\n", and a last line without one).
// Lines are compared as whole strings, so a line that differs only in its terminator is a change, and
// any selection of hunks joins back into a text without losing or doubling a terminator.

/** One contiguous change. Indexes are 0-based positions in the line arrays of the two texts. */
export interface HunkRange {
  index: number;
  currentStart: number;
  currentCount: number;
  incomingStart: number;
  incomingCount: number;
}

/** The result of diffing two texts. */
export interface TextDiff {
  /** Lines of the current text, each with its terminator. */
  currentLines: readonly string[];
  /** Lines of the offered text, each with its terminator. */
  incomingLines: readonly string[];
  hunks: readonly HunkRange[];
  /**
   * True when the edit distance was too large to compute exactly and the whole differing middle part was
   * returned as one hunk.
   */
  coarse: boolean;
}

/** Edit distance beyond which the exact diff is abandoned for one coarse hunk (bounds time and memory). */
export const MAX_EDIT_DISTANCE = 1800;

/** Split a text into lines that keep their terminator (`\n`, `\r\n` or `\r`). An empty text has no lines. */
export function splitLines(text: string): string[] {
  const lines: string[] = [];
  let start = 0;
  const length = text.length;
  for (let i = 0; i < length; i++) {
    const code = text.charCodeAt(i);
    if (code === 10) {
      lines.push(text.slice(start, i + 1));
      start = i + 1;
    } else if (code === 13) {
      if (i + 1 < length && text.charCodeAt(i + 1) === 10) i++;
      lines.push(text.slice(start, i + 1));
      start = i + 1;
    }
  }
  if (start < length) lines.push(text.slice(start));
  return lines;
}

/** The terminator at the end of a line: `\n`, `\r\n`, `\r`, or the empty string for a last line without one. */
export function lineTerminator(line: string): '\n' | '\r\n' | '\r' | '' {
  if (line.endsWith('\r\n')) return '\r\n';
  if (line.endsWith('\n')) return '\n';
  if (line.endsWith('\r')) return '\r';
  return '';
}

/** The text of a line without its terminator. */
export function lineText(line: string): string {
  return line.slice(0, line.length - lineTerminator(line).length);
}

/** True when the text looks binary: it contains a NUL character. */
export function looksBinary(text: string): boolean {
  return text.includes('\u0000');
}

/**
 * Diff two texts by line. Hunks are separated by at least one unchanged line, never empty, and in order.
 * Applying every hunk gives `incoming`, applying none gives `current`, whatever the line endings.
 */
export function diffTexts(current: string, incoming: string): TextDiff {
  return diffLineArrays(splitLines(current), splitLines(incoming));
}

export function diffLineArrays(a: readonly string[], b: readonly string[]): TextDiff {
  const n = a.length;
  const m = b.length;
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) {
    suffix++;
  }
  const aMid = n - prefix - suffix;
  const bMid = m - prefix - suffix;
  if (aMid === 0 && bMid === 0) {
    return { currentLines: a, incomingLines: b, hunks: [], coarse: false };
  }
  if (aMid === 0 || bMid === 0) {
    return {
      currentLines: a,
      incomingLines: b,
      hunks: [
        {
          index: 0,
          currentStart: prefix,
          currentCount: aMid,
          incomingStart: prefix,
          incomingCount: bMid,
        },
      ],
      coarse: false,
    };
  }

  // Intern the middle lines as integers so the inner loop compares numbers.
  const ids = new Map<string, number>();
  const intern = (line: string): number => {
    let id = ids.get(line);
    if (id === undefined) {
      id = ids.size;
      ids.set(line, id);
    }
    return id;
  };
  const x = new Int32Array(aMid);
  const y = new Int32Array(bMid);
  for (let i = 0; i < aMid; i++) x[i] = intern(a[prefix + i] as string);
  for (let j = 0; j < bMid; j++) y[j] = intern(b[prefix + j] as string);

  const ops = myers(x, y, MAX_EDIT_DISTANCE);
  if (ops === undefined) {
    return {
      currentLines: a,
      incomingLines: b,
      hunks: [
        {
          index: 0,
          currentStart: prefix,
          currentCount: aMid,
          incomingStart: prefix,
          incomingCount: bMid,
        },
      ],
      coarse: true,
    };
  }

  const hunks: HunkRange[] = [];
  let ai = 0;
  let bi = 0;
  let open: HunkRange | undefined;
  for (let k = 0; k < ops.length; k++) {
    const op = ops[k];
    if (op === 0) {
      open = undefined;
      ai++;
      bi++;
      continue;
    }
    if (open === undefined) {
      open = {
        index: hunks.length,
        currentStart: prefix + ai,
        currentCount: 0,
        incomingStart: prefix + bi,
        incomingCount: 0,
      };
      hunks.push(open);
    }
    if (op === 1) {
      open.currentCount++;
      ai++;
    } else {
      open.incomingCount++;
      bi++;
    }
  }
  return { currentLines: a, incomingLines: b, hunks, coarse: false };
}

/**
 * Myers' O(ND) greedy algorithm. Returns the edit script as one entry per step, in order:
 * 0 keep, 1 delete a line of `a`, 2 insert a line of `b`. `undefined` when the distance exceeds `maxD`.
 */
function myers(a: Int32Array, b: Int32Array, maxD: number): Uint8Array | undefined {
  const n = a.length;
  const m = b.length;
  const limit = Math.min(n + m, maxD);
  const size = 2 * limit + 3;
  const offset = limit + 1;
  const v = new Int32Array(size);
  // trace[d] holds v for k in [-d, d] as it was before round d.
  const trace: Int32Array[] = [];
  let found = -1;
  for (let d = 0; d <= limit; d++) {
    trace.push(v.slice(offset - d - 1, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let xPos: number;
      if (k === -d || (k !== d && (v[offset + k - 1] as number) < (v[offset + k + 1] as number))) {
        xPos = v[offset + k + 1] as number;
      } else {
        xPos = (v[offset + k - 1] as number) + 1;
      }
      let yPos = xPos - k;
      while (xPos < n && yPos < m && a[xPos] === b[yPos]) {
        xPos++;
        yPos++;
      }
      v[offset + k] = xPos;
      if (xPos >= n && yPos >= m) {
        found = d;
        break;
      }
    }
    if (found >= 0) break;
  }
  if (found < 0) return undefined;

  const reversed: number[] = [];
  let xPos = n;
  let yPos = m;
  for (let d = found; d >= 0; d--) {
    const snapshot = trace[d] as Int32Array;
    const at = (k: number): number => snapshot[k + d + 1] as number;
    const k = xPos - yPos;
    const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const prevX = d === 0 ? 0 : at(prevK);
    const prevY = d === 0 ? 0 : prevX - prevK;
    while (xPos > prevX && yPos > prevY) {
      reversed.push(0);
      xPos--;
      yPos--;
    }
    if (d > 0) {
      reversed.push(xPos === prevX ? 2 : 1);
    }
    xPos = prevX;
    yPos = prevY;
  }
  const ops = new Uint8Array(reversed.length);
  for (let i = 0; i < reversed.length; i++) ops[i] = reversed[reversed.length - 1 - i] as number;
  return ops;
}

/**
 * Join the text that results from accepting the hunks flagged in `accepted` (`accepted[i]` for hunk `i`,
 * missing entries count as rejected). Lines outside the hunks and the lines of rejected hunks come from the
 * current text.
 */
export function applyHunks(diff: TextDiff, accepted: readonly boolean[]): string {
  const { currentLines, incomingLines, hunks } = diff;
  if (hunks.length === 0) return currentLines.join('');
  const parts: string[] = [];
  // Loops instead of spread: a file with hundreds of thousands of lines overflows the argument limit.
  const take = (lines: readonly string[], from: number, to: number): void => {
    for (let i = from; i < to; i++) parts.push(lines[i] as string);
  };
  let position = 0;
  for (const hunk of hunks) {
    take(currentLines, position, hunk.currentStart);
    if (accepted[hunk.index] === true) {
      take(incomingLines, hunk.incomingStart, hunk.incomingStart + hunk.incomingCount);
    } else {
      take(currentLines, hunk.currentStart, hunk.currentStart + hunk.currentCount);
    }
    position = hunk.currentStart + hunk.currentCount;
  }
  take(currentLines, position, currentLines.length);
  return parts.join('');
}

/** Apply all hunks, or none. Cheaper than `applyHunks` for the two common cases. */
export function applyAll(diff: TextDiff, acceptAll: boolean): string {
  return (acceptAll ? diff.incomingLines : diff.currentLines).join('');
}
