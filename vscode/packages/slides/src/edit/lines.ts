/** Small changes of source text that keep its lines and its indentation tidy. */
import {
  commentEnd,
  controlEnd,
  environmentName,
  VERB_COMMANDS,
  VERBATIM_ENVIRONMENTS,
  verbEnd,
} from '../tex';
import type { TextChange, TextRange } from '../types';
import { refuse } from './state';

export const lineStart = (source: string, at: number): number =>
  source.lastIndexOf('\n', at - 1) + 1;

export const lineEnd = (source: string, at: number): number => {
  const end = source.indexOf('\n', at);
  return end < 0 ? source.length : end;
};

/** The space at the start of the line of an offset. */
export function indentAt(source: string, at: number): string {
  return (/^[ \t]*/.exec(source.slice(lineStart(source, at), at)) as RegExpExecArray)[0];
}

const isBlank = (text: string): boolean => /^\s*$/.test(text);

/** Whether nothing but space stands before the offset on its line. */
export const startsLine = (source: string, at: number): boolean =>
  isBlank(source.slice(lineStart(source, at), at));

export const endsLine = (source: string, at: number): boolean =>
  isBlank(source.slice(at, lineEnd(source, at)));

/** Whether an unescaped `%` stands between the start of the line and the offset. */
export function inComment(source: string, at: number): boolean {
  for (let i = lineStart(source, at); i < at; i++) {
    if (source[i] === '\\') i++;
    else if (source[i] === '%') return true;
  }
  return false;
}

/** The offset, or the start of the comments that stand on the lines right above it. */
export function aboveComments(source: string, at: number): number {
  if (!startsLine(source, at)) return at;
  for (;;) {
    const line = lineStart(source, at);
    if (line === 0) return at;
    const above = lineStart(source, line - 1);
    const indent = /^([ \t]*)%/.exec(source.slice(above, line))?.[1];
    if (indent === undefined) return at;
    at = above + indent.length;
  }
}

/**
 * What to take away with a range: its whole lines when nothing else is on them, and a blank line when there would be
 * two in a row, or one next to the start or the end of an environment.
 */
export function removal(source: string, range: TextRange): TextRange {
  let { from, to } = range;
  if (!startsLine(source, from) || !endsLine(source, to)) {
    if (startsLine(source, from)) while (/[ \t]/.test(source[to] ?? '')) to++;
    else while (/[ \t]/.test(source[from - 1] ?? '') && /[\s}]/.test(source[to] ?? '\n')) from--;
    return { from, to };
  }
  from = lineStart(source, from);
  to = Math.min(source.length, lineEnd(source, to) + 1);
  const previous = from > 0 ? source.slice(lineStart(source, from - 1), from - 1) : '';
  const blank = from > 0 && isBlank(previous);
  if (to < source.length && isBlank(source.slice(to, lineEnd(source, to)))) {
    if (blank || /^[ \t]*\\begin\s*\{/.test(previous)) {
      to = Math.min(source.length, lineEnd(source, to) + 1);
    }
  } else if (blank && /^[ \t]*\\end\s*\{/.test(source.slice(to, to + 80))) {
    from = lineStart(source, from - 1);
  }
  return { from, to };
}

export const remove = (source: string, range: TextRange): TextChange => ({
  range: removal(source, range),
  text: '',
});

export const insertAt = (at: number, text: string): TextChange => ({
  range: { from: at, to: at },
  text,
});

/** Text of several lines with another indentation. Verbatim text stays as it is. */
export function indented(text: string, indent: string, first = false): string {
  if (/\\begin\s*\{(verbatim|Verbatim|lstlisting|minted|semiverbatim)/.test(text)) {
    return first ? indent + text : text;
  }
  return text
    .split('\n')
    .map((line, i) => ((i === 0 && !first) || line.trim() === '' ? line : indent + line))
    .join('\n');
}

/** Source of several lines with the indentation of its first line changed from `was` to `now`. */
export function shifted(text: string, was: string, now: string): string {
  return text
    .split('\n')
    .map((line, i) => (i === 0 ? line : line.startsWith(was) ? now + line.slice(was.length) : line))
    .join('\n');
}

/** Refuses text that would break the source around it: open braces, or a frame that begins or ends in it. */
export function checked(text: string, paragraphs = true): string {
  text = text.replace(/\r\n?/g, '\n');
  let depth = 0;
  const environments: string[] = [];
  let at = 0;
  let comment = false;
  while (at < text.length) {
    const char = text[at];
    comment = false;
    if (char === '%') {
      at = commentEnd(text, at);
      comment = text[at - 1] !== '\n';
    } else if (char === '{') {
      depth++;
      at++;
    } else if (char === '}') {
      if (--depth < 0) refuse('The text closes a brace that it does not open.');
      at++;
    } else if (char === '\\') {
      if (at === text.length - 1) refuse('The text ends with a single backslash.');
      const end = controlEnd(text, at);
      const name = text.slice(at + 1, end);
      at = end;
      if (VERB_COMMANDS.has(name)) at = verbEnd(text, name, at);
      else if (name === 'begin' || name === 'end') {
        const environment = environmentName(text, at);
        if (!environment) continue;
        if (environment.name === 'frame' || environment.name === 'document') {
          refuse(`The text cannot hold \\${name}{${environment.name}}.`);
        }
        at = environment.to;
        if (name === 'end') {
          if (environments.pop() !== environment.name)
            refuse(`The text has \\end{${environment.name}} without its \\begin.`);
        } else if (VERBATIM_ENVIRONMENTS.has(environment.name)) {
          const close = text.indexOf(`\\end{${environment.name}}`, at);
          if (close < 0) refuse(`The text does not end its ${environment.name}.`);
          at = close + environment.name.length + 6;
        } else environments.push(environment.name);
      }
    } else at++;
  }
  if (depth > 0) refuse('The text opens a brace that it does not close.');
  if (environments.length > 0) refuse(`The text does not end its ${environments.at(-1)}.`);
  if (!paragraphs && /\n[ \t]*\n|\\par(?![A-Za-z])/.test(text)) {
    refuse('This text cannot have a blank line.');
  }
  // What follows the text must not become a part of its last comment.
  return comment ? `${text}\n` : text;
}

/** A length in cm as it is written. */
export function cm(value: number): string {
  if (!Number.isFinite(value)) refuse('A position or size is not a number.');
  const text = String(Math.round(value * 100) / 100);
  return `${text === '-0' ? '0' : text}cm`;
}
