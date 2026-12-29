import {
  argument,
  type ListItem,
  skipSpace,
  type SlideElement,
  SlideEditRefused,
  type TextChange,
  type TextRange,
} from '../engine';
import type { TextDoc, TextLine } from './doc';
import { readLine, writeLine } from './inline';

/**
 * The text of an element as a document for the text field, and the smallest changes of the source that write an edited
 * document back. Items and paragraphs that were not touched keep their source byte for byte.
 */

const ALIGNING = /^\\begin\{(center|flushleft|flushright)\}/;

/** What is inside `\begin{center}` and the like, and inside a group around the whole text. */
function peel(source: string, range: TextRange): TextRange {
  const text = source.slice(range.from, range.to);
  const environment = ALIGNING.exec(text);
  if (environment) {
    const close = `\\end{${environment[1]}}`;
    if (!text.trimEnd().endsWith(close)) return range;
    return trim(source, {
      from: range.from + environment[0].length,
      to: range.from + text.trimEnd().length - close.length,
    });
  }
  return range;
}

function trim(source: string, { from, to }: TextRange): TextRange {
  while (from < to && /\s/.test(source[from]!)) from++;
  while (to > from && /\s/.test(source[to - 1]!) && source[to - 2] !== '\\') to--;
  return { from, to };
}

/** The paragraphs of a text, which blank lines divide. */
export function paragraphRanges(source: string, range: TextRange): TextRange[] {
  const inner = peel(source, range);
  const ranges: TextRange[] = [];
  let depth = 0;
  let from = inner.from;
  for (let i = inner.from; i < inner.to; i++) {
    const char = source[i];
    if (char === '\\') i++;
    else if (char === '%') {
      const end = source.indexOf('\n', i);
      i = end < 0 || end >= inner.to ? inner.to : end - 1;
    } else if (char === '{') depth++;
    else if (char === '}') depth--;
    else if (char === '\n' && depth === 0) {
      const blank = /^\n[ \t]*\n\s*/.exec(source.slice(i, inner.to));
      if (!blank) continue;
      ranges.push(trim(source, { from, to: i }));
      from = i + blank[0].length;
      i = from - 1;
    }
  }
  ranges.push(trim(source, { from, to: inner.to }));
  const filled = ranges.filter((r) => r.to > r.from);
  return filled.length > 0 ? filled : [ranges[0]!];
}

interface Environment {
  ordered: boolean;
  name: string;
  /** `\begin{itemize}[<+->]` as it is written. */
  open: string;
  /** The space before it on its line. */
  indent?: string;
}

interface Unit {
  text: TextRange;
  level: number;
  ordered: boolean;
  /** `\item<2->[label] `, or nothing for a paragraph. */
  header: string;
  /** Where the header starts. */
  start: number;
  /** The space before the header on its line. */
  indent?: string;
  stack: Environment[];
  /** What stands after the text and is no list: `\pause`, a comment. */
  tail: string;
}

interface Units {
  units: Unit[];
  /** False when something between the items cannot be moved about. */
  movable: boolean;
}

/** The space between the start of the line and `at`, when there is nothing else. */
function indentAt(source: string, at: number): string | undefined {
  const line = source.slice(source.lastIndexOf('\n', at - 1) + 1, at);
  return /^[ \t]*$/.test(line) ? line : undefined;
}

const LIST = /^(itemize|enumerate|description)$/;

function readUnits(
  source: string,
  element: Pick<SlideElement, 'innerRange' | 'items' | 'kind'>,
): Units {
  if (element.kind !== 'list') {
    return {
      movable: true,
      units: paragraphRanges(source, element.innerRange).map((text) => ({
        text,
        level: 0,
        ordered: false,
        header: '',
        start: text.from,
        stack: [],
        tail: '',
      })),
    };
  }
  const items: readonly ListItem[] = element.items ?? [];
  const units: Unit[] = [];
  let movable = true;
  let stack: Environment[] = [];
  let at = element.innerRange.from;
  const gap = (to: number): string => {
    let tail = '';
    let i = at;
    while (i < to) {
      const begin = /^\\(begin|end)\{([a-z]+)\}/.exec(source.slice(i, Math.min(to, i + 40)));
      if (begin && LIST.test(begin[2]!)) {
        const name = begin[2]!;
        let end = i + begin[0].length;
        if (begin[1] === 'begin') {
          for (const char of ['<', '['] as const)
            for (
              let next = argument(source, end, char, to);
              next;
              next = argument(source, end, char, to)
            )
              end = next.to;
          stack = [
            ...stack,
            {
              ordered: name === 'enumerate',
              name,
              open: source.slice(i, end),
              indent: indentAt(source, i),
            },
          ];
        } else stack = stack.slice(0, -1);
        i = end;
        continue;
      }
      if (source[i] === '%') {
        const end = source.indexOf('\n', i);
        const stop = end < 0 || end > to ? to : end;
        tail += `${source.slice(i, stop)}\n`;
        i = stop;
        continue;
      }
      const pause = /^\\pause(\[\d+\])?(?![A-Za-z])/.exec(source.slice(i, i + 20));
      if (pause) {
        tail += `${pause[0]}\n`;
        i += pause[0].length;
        continue;
      }
      if (!/\s/.test(source[i]!)) movable = false;
      i++;
    }
    return tail.trimEnd();
  };
  for (const item of items) {
    const tail = gap(item.range.from);
    const last = units.at(-1);
    if (last) last.tail = tail;
    else if (tail) movable = false;
    // The parser puts the text of an empty item after the space that follows it.
    const empty = item.textRange.from >= item.textRange.to;
    const header = source.slice(item.range.from, item.textRange.from);
    const end = item.range.from + header.trimEnd().length;
    units.push({
      text: empty ? { from: end, to: end } : item.textRange,
      level: stack.length,
      ordered: item.ordered,
      header: empty ? header.trimEnd() : header,
      start: item.range.from,
      indent: indentAt(source, item.range.from),
      stack,
      tail: '',
    });
    at = empty ? end : item.textRange.to;
  }
  const tail = gap(element.innerRange.to);
  const last = units.at(-1);
  if (last) last.tail = tail;
  if (units.some((unit) => unit.level === 0)) movable = false;
  return { units, movable };
}

export function readDoc(
  source: string,
  element: Pick<SlideElement, 'innerRange' | 'items' | 'kind'>,
): TextDoc {
  const lines = readUnits(source, element).units.map(
    ({ text, level, ordered }, from): TextLine => ({
      ...readLine(source.slice(text.from, text.to)),
      level: element.kind === 'list' ? Math.max(1, level) : 0,
      ordered,
      from,
    }),
  );
  if (lines.length > 0) return { lines };
  return { lines: [{ atoms: [], level: element.kind === 'list' ? 1 : 0, ordered: false }] };
}

export const readRange = (source: string, range: TextRange): TextDoc => ({
  lines: [{ ...readLine(source.slice(range.from, range.to)), level: 0, ordered: false, from: 0 }],
});

/** The changes that bring the smallest part of `range` to `text`. */
export function smallest(source: string, range: TextRange, text: string): TextChange[] {
  const old = source.slice(range.from, range.to);
  if (old === text) return [];
  const most = Math.min(old.length, text.length);
  let start = 0;
  while (start < most && old.charCodeAt(start) === text.charCodeAt(start)) start++;
  let end = 0;
  while (
    end < most - start &&
    old.charCodeAt(old.length - 1 - end) === text.charCodeAt(text.length - 1 - end)
  )
    end++;
  // Never cut a character outside the basic plane in half.
  if (start > 0 && (old.charCodeAt(start - 1) & 0xfc00) === 0xd800) start--;
  if (end > 0 && (old.charCodeAt(old.length - end) & 0xfc00) === 0xdc00) end--;
  return [
    {
      range: { from: range.from + start, to: range.to - end },
      text: text.slice(start, text.length - end),
    },
  ];
}

/** An item: its header, a space where one is needed, and its text. */
function item(header: string, text: string): string {
  const safe = /^\[/.test(text) ? `{[}${text.slice(1)}` : text;
  if (safe === '') return header.trimEnd();
  return /\s$/.test(header) || !/^[A-Za-z<[]/.test(safe) ? header + safe : `${header} ${safe}`;
}

export function writeDoc(
  source: string,
  element: Pick<SlideElement, 'innerRange' | 'items' | 'kind'>,
  doc: TextDoc,
): TextChange[] {
  const { units, movable } = readUnits(source, element);
  const lines = doc.lines.map((line, i) => ({
    ...line,
    // An item is at most one level below the one before it.
    level: Math.min(line.level, i === 0 ? 1 : Math.max(1, doc.lines[i - 1]!.level) + 1),
  }));
  const same = (line: TextLine | undefined, unit: Unit | undefined, index: number) =>
    !!line &&
    !!unit &&
    line.from === index &&
    line.level === unit.level &&
    (line.level === 0 || line.ordered === unit.ordered);
  let start = 0;
  while (start < units.length && same(lines[start], units[start], start)) start++;
  let end = 0;
  while (
    end < units.length - start &&
    end < lines.length - start &&
    same(lines[lines.length - 1 - end], units[units.length - 1 - end], units.length - 1 - end)
  )
    end++;

  const changes: TextChange[] = [];
  const keep = (line: TextLine, unit: Unit) => {
    const text = writeLine(line);
    if (text === source.slice(unit.text.from, unit.text.to)) return;
    if (unit.header && unit.text.from === unit.text.to) {
      const written = item(unit.header, text);
      changes.push({
        range: { from: unit.text.from, to: unit.text.to },
        text: written.slice(Math.min(written.length, unit.header.length)),
      });
    } else
      changes.push(
        ...smallest(
          source,
          unit.text,
          unit.header && /^\[/.test(text) ? `{[}${text.slice(1)}` : text,
        ),
      );
  };
  for (let i = 0; i < start; i++) keep(lines[i]!, units[i]!);

  if (start < units.length - end || start < lines.length - end) {
    if (!movable)
      throw new SlideEditRefused(
        'There is LaTeX between the items of this list that this editor does not know. Its text can be changed, but items can only be added or moved in the source.',
      );
    changes.push(...region(source, element, units, lines, start, end));
  }
  for (let i = 0; i < end; i++) {
    keep(lines[lines.length - end + i]!, units[units.length - end + i]!);
  }
  return changes;
}

/** Writes the lines between the kept ones, with the list environments they need. */
function region(
  source: string,
  element: Pick<SlideElement, 'innerRange' | 'items' | 'kind'>,
  units: readonly Unit[],
  lines: readonly TextLine[],
  start: number,
  end: number,
): TextChange[] {
  const before = units[start - 1];
  const after = end > 0 ? units[units.length - end] : undefined;
  const whole = element.kind === 'list' ? element.innerRange : undefined;
  const from = before ? before.text.to : (whole?.from ?? units[0]!.text.from);
  const to = after ? after.start : (whole?.to ?? units.at(-1)!.text.to);

  const lineStart = source.lastIndexOf('\n', element.innerRange.from - 1) + 1;
  const margin = /^[ \t]*/.exec(source.slice(lineStart, element.innerRange.from))![0];
  const first = units.find((unit) => unit.level === 1);
  const column = first && first.start - (source.lastIndexOf('\n', first.start - 1) + 1);
  const step = first && column !== undefined ? Math.max(0, Math.min(8, column - margin.length)) : 2;
  const pad = (level: number) => margin + ' '.repeat(Math.max(0, level) * step);

  let stack = before ? [...before.stack] : [];
  const out: string[] = [];
  const close = (level: number) => {
    while (stack.length > level) {
      const environment = stack.at(-1)!;
      stack = stack.slice(0, -1);
      out.push(`${environment.indent ?? pad(stack.length)}\\end{${environment.name}}`);
    }
  };
  const open = (environment: Environment) => {
    out.push(`${environment.indent ?? pad(stack.length)}${environment.open}`);
    stack = [...stack, environment];
  };
  const tail = (text: string) => {
    if (text) out.push(...text.split('\n').map((line) => pad(stack.length) + line));
  };
  if (before) tail(before.tail);

  let header = before?.header ?? '';
  lines.slice(start, lines.length - end).forEach((line, i) => {
    const text = writeLine(line);
    const old = line.from === undefined ? undefined : units[line.from];
    if (line.level === 0) {
      close(0);
      if (out.length > 0 || before) out.push('');
      out.push((i === 0 && !before ? '' : margin) + text);
      return;
    }
    close(line.level);
    const known = (level: number): Environment | undefined => {
      const environment = old?.stack[level];
      return environment && (level < line.level - 1 || environment.ordered === line.ordered)
        ? environment
        : undefined;
    };
    if (stack.length === line.level && stack.at(-1)!.ordered !== line.ordered)
      close(line.level - 1);
    while (stack.length < line.level) {
      const name = line.ordered ? 'enumerate' : 'itemize';
      open(known(stack.length) ?? { ordered: line.ordered, name, open: `\\begin{${name}}` });
    }
    // A new item shows on the steps of the one before it.
    const spec = /^\\item\s*(<[^>]*>)/.exec(header)?.[1] ?? '';
    const own = old?.header ? old.header : `\\item${spec} `;
    header = own;
    const sibling =
      old?.level === line.level ? old : before?.level === line.level ? before : undefined;
    out.push(`${sibling?.indent ?? pad(stack.length)}${item(own, text)}`);
    if (old) tail(old.tail);
  });

  if (after) {
    let shared = 0;
    while (shared < stack.length && stack[shared] === after.stack[shared]) shared++;
    close(shared);
    for (const environment of after.stack.slice(shared)) open(environment);
  } else close(0);

  let text = out.join('\n');
  if (before) text = out.length > 0 ? `\n${text}` : '';
  else text = text.replace(/^[ \t]+/, '');
  if (after) text += after.level === 0 ? `\n\n${margin}` : `\n${after.indent ?? pad(after.level)}`;
  return smallest(source, { from, to }, text);
}

/** Where the text of an element without a paragraph starts, for one that is empty. */
export const textStart = (source: string, range: TextRange): number =>
  Math.min(range.to, skipSpace(source, range.from));
