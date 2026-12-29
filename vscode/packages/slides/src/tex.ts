/**
 * Reading TeX source without running it. The rules for comments, verbatim text and pictures are those of
 * `core/src/tikz/tex.ts`, so that a picture has the same index here as in the diagram editor.
 */

const BACKSLASH = 92;
const PERCENT = 37;
const OPEN = 123;
const CLOSE = 125;

/** Environments that TeX reads character by character. */
export const VERBATIM_ENVIRONMENTS: ReadonlySet<string> = new Set([
  'verbatim',
  'verbatim*',
  'Verbatim',
  'Verbatim*',
  'BVerbatim',
  'LVerbatim',
  'semiverbatim',
  'lstlisting',
  'minted',
  'comment',
  'filecontents',
  'filecontents*',
]);

function isLetter(code: number): boolean {
  return (code >= 97 && code <= 122) || (code >= 65 && code <= 90) || code === 64;
}

export function isSpace(code: number): boolean {
  return code === 32 || code === 10 || code === 9 || code === 13;
}

/** The offset after the control sequence at `at` (`\` plus letters, or one other character). */
export function controlEnd(source: string, at: number): number {
  let end = at + 1;
  while (end < source.length && isLetter(source.charCodeAt(end))) end++;
  return end === at + 1 ? Math.min(source.length, at + 2) : end;
}

/** The offset after the comment at `at`, with its line break. */
export function commentEnd(source: string, at: number): number {
  const end = source.indexOf('\n', at);
  return end < 0 ? source.length : end + 1;
}

/** The offset after spaces, line breaks and comments. With `paragraph` set it stops before a blank line. */
export function skipSpace(source: string, at: number, paragraph = false): number {
  let breaks = 0;
  const start = at;
  while (at < source.length) {
    const code = source.charCodeAt(at);
    if (code === PERCENT) {
      at = commentEnd(source, at);
      breaks = 1;
    } else if (isSpace(code)) {
      if (code === 10 && ++breaks > 1 && paragraph) return start;
      at++;
    } else break;
  }
  return at;
}

/** The offset after the group opening at `at` (`{`, `[` or `<`), or `undefined` when it never closes. */
export function groupEnd(source: string, at: number, limit = source.length): number | undefined {
  const open = source.charCodeAt(at);
  const close = open === OPEN ? CLOSE : open === 91 ? 93 : 62;
  let depth = 0;
  let braces = 0;
  for (let i = at; i < limit; i++) {
    const code = source.charCodeAt(i);
    if (code === BACKSLASH) i++;
    else if (code === PERCENT) i = commentEnd(source, i) - 1;
    else if (open === OPEN) {
      if (code === OPEN) depth++;
      else if (code === CLOSE && --depth === 0) return i + 1;
    } else if (code === OPEN) braces++;
    else if (code === CLOSE) {
      // The group around the option list ends before the list does.
      if (--braces < 0) return undefined;
    } else if (braces === 0 && code === open) depth++;
    else if (braces === 0 && code === close && --depth === 0) return i + 1;
  }
  return undefined;
}

/** The source with every comment removed. Line breaks stay. */
export function stripComments(source: string): string {
  if (!source.includes('%')) return source;
  let out = '';
  let kept = 0;
  for (let at = 0; at < source.length; at++) {
    const code = source.charCodeAt(at);
    if (code === BACKSLASH) at++;
    else if (code === PERCENT) {
      out += source.slice(kept, at);
      const end = source.indexOf('\n', at);
      kept = end < 0 ? source.length : end;
      at = kept - 1;
    }
  }
  return out + source.slice(kept);
}

export interface Argument {
  /** With its delimiters. */
  from: number;
  to: number;
  /** What is between them. */
  text: string;
}

/** The group with the given opening character at `at`, after spaces. */
export function argument(
  source: string,
  at: number,
  open: '{' | '[' | '<',
  limit = source.length,
): Argument | undefined {
  const from = skipSpace(source, at, true);
  if (from >= limit || source[from] !== open) return undefined;
  const to = groupEnd(source, from, limit);
  return to === undefined ? undefined : { from, to, text: source.slice(from + 1, to - 1) };
}

export interface Command {
  from: number;
  to: number;
  /** Without the backslash. */
  name: string;
}

/** The environment name after `\begin` or `\end`, and the offset after its brace. */
export function environmentName(
  source: string,
  at: number,
): { name: string; to: number } | undefined {
  while (at < source.length && isSpace(source.charCodeAt(at))) at++;
  if (source.charCodeAt(at) !== OPEN) return undefined;
  const close = source.indexOf('}', at);
  if (close < 0 || close - at > 80) return undefined;
  const name = source.slice(at + 1, close).trim();
  return /^[A-Za-z0-9@*:-]+$/.test(name) ? { name, to: close + 1 } : undefined;
}

/** The offset after a `\verb`-like command whose name ends at `at`. */
export function verbEnd(source: string, name: string, at: number): number {
  let open = source[at] === '*' ? at + 1 : at;
  if (name === 'lstinline' && source[open] === '[') open = groupEnd(source, open) ?? open;
  if (name === 'mintinline') {
    if (source[open] === '[') open = groupEnd(source, open) ?? open;
    if (source[open] === '{') open = groupEnd(source, open) ?? open;
  }
  if (source[open] === '{') return groupEnd(source, open) ?? source.length;
  const close = source.indexOf(source.charAt(open), open + 1);
  const line = source.indexOf('\n', open);
  if (close < 0 || (line >= 0 && line < close)) return line < 0 ? source.length : line;
  return close + 1;
}

export const VERB_COMMANDS: ReadonlySet<string> = new Set(['verb', 'lstinline', 'mintinline']);

/** The next control sequence outside comments, from `at` on. */
export function nextCommand(source: string, at: number, limit: number): Command | undefined {
  while (at < limit) {
    const code = source.charCodeAt(at);
    if (code === PERCENT) at = commentEnd(source, at);
    else if (code === BACKSLASH) {
      const to = controlEnd(source, at);
      return { from: at, to, name: source.slice(at + 1, to) };
    } else at++;
  }
  return undefined;
}
