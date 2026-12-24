import { type CommentAnchor, MAX_QUOTE } from './format';

/**
 * Finds the text a comment belongs to. Text is compared with every run of white space as one space, so a
 * line wrapped anew or a CRLF file does not count as a change. A comment whose text was edited stays
 * between the words that surrounded it, marked as changed. A comment whose text was removed, or could be at
 * one of several places, has no place: it is never put somewhere by guess.
 * Kotlin: `engine/comments/CommentAnchoring.kt`.
 */
export interface Place {
  /** Offsets into the text as given. */
  readonly start: number;
  readonly end: number;
  /** The commented text is not there any more; the place is what now stands between its surroundings. */
  readonly changed?: true;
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
/** An edited passage is found again between its surroundings: a side needs this many characters. */
const SIDE = 16;
/** How much of one side, next to the passage, the edit may have changed too. */
const TOUCHED = 24;
/** The new text is at most twice as long as the old one, and this much more. */
const GROWTH = 40;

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

/** A stretch of the normalized text that the passage could have become; empty when it was removed. */
interface Gap {
  readonly from: number;
  readonly to: number;
  /** The same stretch with the white space around it: from one side to the other. */
  readonly low: number;
  readonly high: number;
  /** Characters of one side, next to the passage, that do not stand any more. */
  readonly trim: number;
  /** Both sides stand as they were kept. */
  readonly whole: boolean;
}

/** Where one reading of a side stands: where it ends (before the passage) or starts (after it). */
interface Side {
  readonly at: readonly number[];
  readonly trim: number;
}

/** The spaces at either end of normalized text, which has no other white space to strip. */
const lead = (text: string): number => text.length - text.replace(/^ +/, '').length;
const bare = (text: string): string => text.replace(/^ +| +$/g, '');

/**
 * Where one side of the passage still stands. A side that is short because the file ended there counts only
 * at that end of the file. A longer side stands as a whole, or, when the edit reached into it, with `SIDE`
 * characters that end at a word at most `TOUCHED` characters away from the passage.
 */
function sides(text: string, kept: string, before: boolean): Side[] {
  const side = bare(kept);
  if (side.length < SIDE) {
    // Short, and not because the file ended: too little to go by.
    if (kept.length >= CONTEXT - 1) return [];
    const first = lead(text);
    const last = text.replace(/ +$/, '').length;
    const there = before ? text.startsWith(side, first) : text.slice(0, last).endsWith(side);
    return there ? [{ at: [before ? first + side.length : last - side.length], trim: 0 }] : [];
  }
  const found: Side[] = [];
  const add = (key: string, trim: number): void => {
    const at = matches(text, key).map((index) => (before ? index + key.length : index));
    if (at.length > 0) found.push({ at, trim });
  };
  add(side, 0);
  for (let trim = 1; trim <= TOUCHED && side.length - trim >= SIDE; trim++) {
    const cut = before ? side.length - trim : trim;
    if (side.charAt(before ? cut : cut - 1) !== ' ') continue;
    const key = before ? side.slice(cut - SIDE, cut) : side.slice(cut, cut + SIDE);
    add(bare(key), trim);
  }
  return found;
}

/**
 * The stretches between the two surroundings of the passage. One side that says something must stand as a
 * whole, so that a sentence built like its neighbour is not taken for it.
 */
function gaps(text: string, anchor: CommentAnchor): Gap[] {
  const tells = (kept: string): boolean => bare(kept).length >= SIDE;
  const found: Gap[] = [];
  const after = sides(text, anchor.after, false);
  for (const left of sides(text, anchor.before, true)) {
    for (const right of after) {
      if (
        !(left.trim === 0 && tells(anchor.before)) &&
        !(right.trim === 0 && tells(anchor.after))
      ) {
        continue;
      }
      if (left.trim > 0 && right.trim > 0) continue;
      const trim = left.trim + right.trim;
      const limit = 2 * anchor.quote.length + GROWTH + trim;
      for (const end of left.at) {
        const start = right.at.find((at) => at >= end);
        // Only the nearest pair: another `before` that stands closer is the one that counts.
        if (start === undefined || left.at.some((other) => other > end && other <= start)) continue;
        const between = text.slice(end, start);
        if (bare(between).length > limit) continue;
        const from = end + lead(between);
        const to = from + bare(between).length;
        found.push({ from, to, low: end, high: start, trim, whole: trim === 0 });
      }
    }
  }
  return found;
}

/**
 * The one stretch between the surroundings, `'ambiguous'` when there are several, `undefined` when there is
 * none. Stretches that overlap are one place, read with as much of its surroundings as stands.
 */
function between(text: string, anchor: CommentAnchor): Gap | 'ambiguous' | undefined {
  const all = gaps(text, anchor).sort((a, b) => a.trim - b.trim || a.from - b.from);
  const [best] = all;
  if (!best) return undefined;
  return all.some((gap) => gap.low > best.high || gap.high < best.low) ? 'ambiguous' : best;
}

/** Where the anchor's text is in `source` now. */
export function locate(anchor: CommentAnchor, source: string): Located {
  const { text, offsets } = normalizeText(source);
  const found = matches(text, anchor.quote);
  const range = (from: number, to: number): Place => ({
    start: offsets[from] ?? 0,
    end: (offsets[to - 1] ?? 0) + 1,
  });
  const place = (at: number): Place => range(at, at + anchor.quote.length);
  const changed = (gap: Gap): Place => ({ ...range(gap.from, gap.to), changed: true });
  /** When the passages that read as the text do not say where the comment is. */
  const edited = (lost: Lost): Located => {
    const gap = between(text, anchor);
    if (gap === undefined) return { lost };
    if (gap === 'ambiguous') return { lost: 'ambiguous' };
    return gap.to > gap.from ? changed(gap) : { lost: 'gone' };
  };
  if (found.length === 0) return edited('gone');
  /**
   * A passage whose surroundings agree only in part is a twin of the commented one when another spot, between
   * both whole sides, holds other text.
   */
  const partial = (at: number): Located => {
    const gap = between(text, anchor);
    const elsewhere =
      typeof gap === 'object' &&
      gap.whole &&
      gap.to > gap.from &&
      (at >= gap.to || at + anchor.quote.length <= gap.from);
    return elsewhere ? changed(gap) : place(at);
  };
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
      ? partial(best.at)
      : edited('ambiguous');
  }
  // The only passage left. One that had twins could be another of them, so its surroundings must agree.
  const sure =
    anchor.occurrences === 1
      ? best.score >= 8 || anchor.quote.length >= ENOUGH
      : best.score >= ENOUGH;
  return sure ? partial(best.at) : edited('gone');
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
