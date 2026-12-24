import { type CommentAnchor, MAX_QUOTE } from './format';

/**
 * Finds the text a comment belongs to. Text is compared with every run of white space as one space, so a
 * line wrapped anew or a CRLF file does not count as a change. A comment whose text is gone, or could be
 * one of several passages, has no place: it is never put somewhere by guess.
 * Kotlin: `engine/comments/CommentAnchoring.kt`.
 */
export interface Place {
  /** Offsets into the text as given. */
  readonly start: number;
  readonly end: number;
}

/** Why a comment has no place: its text is not in the file, or several passages could be it. */
export type Lost = 'gone' | 'ambiguous';

export type Located = Place | { readonly lost: Lost };

/** Characters kept on each side of the commented text. */
const CONTEXT = 48;
/** A passage that is not the only candidate needs this much of its surroundings to agree. */
const ENOUGH = 12;
/** And this much more than the next best. */
const MARGIN = 6;

interface Normalized {
  readonly text: string;
  /** For each character of `text`, its offset in the original. */
  readonly offsets: readonly number[];
}

function isSpace(char: string): boolean {
  return char === ' ' || char === '\n' || char === '\r' || char === '\t' || char === '\f';
}

/** The text with single spaces. */
export function normalizeText(source: string): Normalized {
  let text = '';
  const offsets: number[] = [];
  for (let i = 0; i < source.length; i++) {
    const char = source.charAt(i);
    if (!isSpace(char)) text += char;
    else if (text.endsWith(' ')) continue;
    else text += ' ';
    offsets.push(i);
  }
  return { text, offsets };
}

function matches(text: string, quote: string): number[] {
  const found: number[] = [];
  for (let at = text.indexOf(quote); at >= 0; at = text.indexOf(quote, at + 1)) found.push(at);
  return found;
}

const isHigh = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;
const isLow = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;

/** `text` without a half of a surrogate pair at either end. */
function whole(text: string): string {
  const from = isLow(text.charCodeAt(0)) ? 1 : 0;
  const to = isHigh(text.charCodeAt(text.length - 1)) ? text.length - 1 : text.length;
  return text.slice(from, to);
}

/**
 * The anchor of the selection `[start, end)` of `source`, or `undefined` when it holds no text or more than
 * a comment can keep.
 */
export function makeAnchor(
  file: string,
  source: string,
  start: number,
  end: number,
): CommentAnchor | undefined {
  const { text, offsets } = normalizeText(source);
  let from = offsets.findIndex((offset) => offset >= start);
  if (from < 0) return undefined;
  let to = from;
  while (to < text.length && (offsets[to] ?? end) < end) to++;
  while (from < to && text.charAt(from) === ' ') from++;
  while (to > from && text.charAt(to - 1) === ' ') to--;
  const quote = whole(text.slice(from, to));
  if (quote === '' || quote.length > MAX_QUOTE) return undefined;
  from = text.indexOf(quote, from);
  const all = matches(text, quote);
  return {
    file,
    quote,
    before: whole(text.slice(Math.max(0, from - CONTEXT), from)),
    after: whole(text.slice(from + quote.length, from + quote.length + CONTEXT)),
    occurrence: all.indexOf(from) + 1,
    occurrences: all.length,
  };
}

/** How many characters of the surroundings of the passage at `at` agree with the anchor's. */
function agreement(
  text: string,
  at: number,
  anchor: CommentAnchor,
): { score: number; full: boolean } {
  const { quote, before, after } = anchor;
  let left = 0;
  while (
    left < before.length &&
    left < at &&
    text.charAt(at - 1 - left) === before.charAt(before.length - 1 - left)
  ) {
    left++;
  }
  let right = 0;
  const behind = at + quote.length;
  while (right < after.length && text.charAt(behind + right) === after.charAt(right)) right++;
  return { score: left + right, full: left === before.length && right === after.length };
}

/** Where the anchor's text is in `source` now. */
export function locate(anchor: CommentAnchor, source: string): Located {
  const { text, offsets } = normalizeText(source);
  const found = matches(text, anchor.quote);
  if (found.length === 0) return { lost: 'gone' };
  const place = (at: number): Place => ({
    start: offsets[at] ?? 0,
    end: (offsets[at + anchor.quote.length - 1] ?? 0) + 1,
  });
  const scored = found.map((at) => ({ at, ...agreement(text, at, anchor) }));
  const full = scored.filter((match) => match.full);
  if (full.length === 1 && full[0]) return place(full[0].at);
  if (full.length > 1) {
    // Equal passages with equal surroundings: only the count tells them apart.
    const match = found.length === anchor.occurrences ? found[anchor.occurrence - 1] : undefined;
    return match === undefined ? { lost: 'ambiguous' } : place(match);
  }
  const [best, next] = [...scored].sort((a, b) => b.score - a.score);
  if (!best) return { lost: 'gone' };
  if (next) {
    return best.score >= ENOUGH && best.score - next.score >= MARGIN
      ? place(best.at)
      : { lost: 'ambiguous' };
  }
  // The only passage left. One that had twins could be another of them, so its surroundings must agree.
  const sure =
    anchor.occurrences === 1
      ? best.score >= 8 || anchor.quote.length >= ENOUGH
      : best.score >= ENOUGH;
  return sure ? place(best.at) : { lost: 'gone' };
}

/** Every passage of `source` that reads as `quote` does, white space aside. */
export function passages(source: string, quote: string): Place[] {
  const { text, offsets } = normalizeText(source);
  const wanted = normalizeText(quote).text.trim();
  if (wanted === '') return [];
  return matches(text, wanted).map((at) => ({
    start: offsets[at] ?? 0,
    end: (offsets[at + wanted.length - 1] ?? 0) + 1,
  }));
}
