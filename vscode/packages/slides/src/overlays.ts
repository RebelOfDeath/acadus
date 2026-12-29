/** Overlay specifications of Beamer: which steps `<2->`, `<+->` and `\pause` mean. */
import type { StepRange } from './types';

const VALID = /^[\s\d+\-.,|:@()*A-Za-z]*$/;

/** Whether what is between `<` and `>` can be an overlay specification. */
export function isOverlaySpec(text: string): boolean {
  return VALID.test(text) && /[\d+.*-]/.test(text);
}

function normalize(ranges: readonly StepRange[]): StepRange[] {
  const sorted = ranges
    .filter((range) => range.to === undefined || range.to >= range.from)
    .sort((a, b) => a.from - b.from);
  const out: StepRange[] = [];
  for (const range of sorted) {
    const last = out.at(-1);
    if (last && (last.to === undefined || range.from <= last.to + 1)) {
      if (last.to === undefined) continue;
      if (range.to === undefined) delete last.to;
      else last.to = Math.max(last.to, range.to);
    } else out.push({ ...range });
  }
  const only = out[0];
  return out.length === 1 && only && only.from <= 1 && only.to === undefined ? [] : out;
}

/** Steps on which both show. Empty means always. */
export function intersectSteps(a: readonly StepRange[], b: readonly StepRange[]): StepRange[] {
  if (a.length === 0) return b.map((range) => ({ ...range }));
  if (b.length === 0) return a.map((range) => ({ ...range }));
  const both: StepRange[] = [];
  for (const x of a) {
    for (const y of b) {
      const from = Math.max(x.from, y.from);
      const to = Math.min(x.to ?? Infinity, y.to ?? Infinity);
      if (to >= from) both.push(to === Infinity ? { from } : { from, to });
    }
  }
  // Nothing in common: it never shows.
  return both.length > 0 ? normalize(both) : [{ from: 0, to: 0 }];
}

/** Whether something with these steps shows on `step`. */
export function showsOn(steps: readonly StepRange[], step: number): boolean {
  return (
    steps.length === 0 ||
    steps.some((range) => step >= range.from && (range.to === undefined || step <= range.to))
  );
}

/** Step ranges as Beamer writes them, for example `2-` or `1,3-4`. Empty for always. */
export function formatSteps(steps: readonly StepRange[]): string {
  return normalize(steps)
    .map(({ from, to }) =>
      to === undefined ? `${from}-` : to === from ? `${from}` : `${from}-${to}`,
    )
    .join(',');
}

/** The counter `beamerpauses` while a frame is read from top to bottom. */
export class OverlayState {
  counter = 1;
  /** The last step that something names. */
  last = 1;
  /** Where `\pause` or `\onslide` left the text that follows. Empty: it shows always. */
  base: StepRange[] = [];

  /** The steps of a specification; the counter moves on when it has a `+`. */
  resolve(spec: string): StepRange[] {
    const ranges: StepRange[] = [];
    let visible = false;
    for (const part of spec.split('|')) {
      let text = part.trim();
      const mode = /^([a-z]+)\s*:/i.exec(text);
      if (mode) {
        if (!/^(beamer|presentation|all)$/i.test(mode[1] as string)) continue;
        text = text.slice(mode[0].length).trim();
      }
      const action = /^([a-z]+)\s*@/i.exec(text);
      if (action) text = text.slice(action[0].length).trim();
      const shows = !action || /^(only|uncover|visible|onslide)$/i.test(action[1] as string);
      if (shows && text !== '') visible = true;
      for (const piece of text.split(',')) {
        const range = this.range(piece.trim());
        if (range && shows) ranges.push(range);
      }
    }
    if (spec.includes('+')) this.counter++;
    if (!visible) return [];
    const steps = normalize(ranges);
    return ranges.length === 0 ? [{ from: 0, to: 0 }] : steps;
  }

  private number(text: string): number | undefined {
    const match = /^(\d+|[+.])(?:\((-?\d+)\))?$/.exec(text);
    if (!match) return undefined;
    const base =
      match[1] === '+' ? this.counter : match[1] === '.' ? this.counter - 1 : Number(match[1]);
    return base + Number(match[2] ?? 0);
  }

  private range(text: string): StepRange | undefined {
    if (text === '*') return { from: 1 };
    if (text === '') return undefined;
    const match = /^([^-]*(?:\(-?\d+\))?)(-?)((?:[^-(]*(?:\(-?\d+\))?)?)$/.exec(text);
    if (!match) return undefined;
    const first = (match[1] as string).trim();
    const second = (match[3] as string).trim();
    const from = first === '' ? 1 : this.number(first);
    if (from === undefined) return undefined;
    let to = match[2] === '' ? from : undefined;
    if (second !== '') {
      to = this.number(second);
      if (to === undefined) return undefined;
    }
    this.last = Math.max(this.last, from, to ?? 0);
    return to === undefined ? { from } : { from, to };
  }

  /** `\pause`, or `\pause[n]`. */
  pause(to?: number): void {
    this.counter = to ?? this.counter + 1;
    this.last = Math.max(this.last, this.counter);
    this.base = this.counter <= 1 ? [] : [{ from: this.counter }];
  }
}
