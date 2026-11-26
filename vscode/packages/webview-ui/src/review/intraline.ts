import type { LineView } from './protocol';

/** A range of characters inside one line. */
export interface Span {
  from: number;
  to: number;
}

/**
 * The part of two lines that differs: what is left after removing the common start and the common end.
 * Returns `undefined` when the lines are equal.
 */
export function changedSpans(a: string, b: string): { a: Span; b: Span } | undefined {
  if (a === b) return undefined;
  let start = 0;
  const limit = Math.min(a.length, b.length);
  while (start < limit && a.charCodeAt(start) === b.charCodeAt(start)) start++;
  // Do not split a surrogate pair.
  if (start > 0 && isHighSurrogate(a.charCodeAt(start - 1))) start--;
  let end = 0;
  while (
    end < limit - start &&
    a.charCodeAt(a.length - 1 - end) === b.charCodeAt(b.length - 1 - end)
  ) {
    end++;
  }
  if (end > 0 && isLowSurrogate(a.charCodeAt(a.length - end))) end--;
  return {
    a: { from: start, to: a.length - end },
    b: { from: start, to: b.length - end },
  };
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/** Share of the longer line that the common start and end cover, from 0 to 1. */
export function similarity(a: string, b: string): number {
  const longest = Math.max(a.length, b.length);
  if (longest === 0) return 1;
  const spans = changedSpans(a, b);
  if (!spans) return 1;
  const changed = Math.max(spans.a.to - spans.a.from, spans.b.to - spans.b.from);
  return (longest - changed) / longest;
}

/**
 * Which removed line goes with which added line for the highlighting inside lines. Sides of equal length
 * pair by position. Otherwise lines pair by position as long as they are similar enough to be an edit of
 * the same line, and the rest stay unpaired.
 */
export function pairLines(
  current: readonly LineView[],
  incoming: readonly LineView[],
): [number, number][] {
  const pairs: [number, number][] = [];
  const count = Math.min(current.length, incoming.length);
  const sameLength = current.length === incoming.length;
  for (let i = 0; i < count; i++) {
    const a = current[i]?.t ?? '';
    const b = incoming[i]?.t ?? '';
    if (sameLength ? a !== b : similarity(a, b) >= 0.5) pairs.push([i, i]);
  }
  return pairs;
}
