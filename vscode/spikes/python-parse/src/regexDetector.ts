import { decodeLiteral } from './literal.js';
import { fromRawCall, type Candidate, type Detector } from './rules.js';

/**
 * Regex backend, the strongest version that stays regex-based: one lexing pass with a regular
 * expression blanks comments and string bodies, then a second regex finds `name(` and a bracket
 * counter splits the arguments. It reuses the shared rules, so the only differences from the
 * tree-sitter backend are in what it can see.
 */

const STRING = String.raw`[rRuUbBfF]{0,2}(?:"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*')`;
const LEXER = new RegExp(String.raw`(#[^\n]*)|(${STRING})`, 'g');
const STR_START = '';
const STR_FILL = '';

const KEYWORDS = new Set([
  'def', 'class', 'if', 'elif', 'while', 'for', 'in', 'not', 'and', 'or', 'return', 'yield',
  'assert', 'lambda', 'with', 'await', 'else', 'is', 'del', 'raise', 'import', 'from', 'except',
]);

interface Masked {
  /** Same length as the source: comments become spaces, each string literal becomes STR_START + STR_FILL*. */
  text: string;
  strings: Map<number, string>;
}

function mask(source: string): Masked {
  const strings = new Map<number, string>();
  const text = source.replace(LEXER, (match: string, comment: string | undefined, _str: string | undefined, offset: number) => {
    if (comment !== undefined) return ' '.repeat(match.length);
    strings.set(offset, match);
    // Keep newlines so line numbers survive; they are inside triple-quoted strings only.
    return STR_START + match.slice(1).replace(/[^\n]/g, STR_FILL);
  });
  return { text, strings };
}

const CALL = /([A-Za-z_][A-Za-z0-9_]*)[ \t\r\n]*\(/g;
const IDENT_CHAR = /[A-Za-z0-9_]/;

export class RegexDetector implements Detector {
  readonly name = 'regex';

  detect(source: string): Candidate[] {
    const { text, strings } = mask(source);
    const lineStarts = computeLineStarts(source);
    const out: Candidate[] = [];
    CALL.lastIndex = 0;
    for (let m = CALL.exec(text); m; m = CALL.exec(text)) {
      const name = m[1] as string;
      const nameStart = m.index;
      // The regex can start in the middle of a number or after a string prefix; require an identifier boundary.
      if (nameStart > 0 && IDENT_CHAR.test(text[nameStart - 1] as string)) continue;
      if (KEYWORDS.has(name)) continue;
      if (previousWord(text, nameStart) === 'def' || previousWord(text, nameStart) === 'class') continue;
      const open = m.index + m[0].length - 1;
      const close = matchingParen(text, open);
      const args = splitArgs(text.slice(open + 1, close));
      let first: string | null = null;
      for (const arg of args) {
        const lit = literalValue(arg.text, open + 1 + arg.offset, strings);
        if (lit !== null) {
          first = lit;
          break;
        }
      }
      const candidate = fromRawCall({
        calleeName: name,
        firstStringArg: first,
        line: lineOf(lineStarts, callStart(text, nameStart)),
      });
      if (candidate) out.push(candidate);
    }
    return out;
  }
}

function previousWord(text: string, index: number): string {
  let i = index - 1;
  while (i >= 0 && /\s/.test(text[i] as string)) i--;
  const end = i + 1;
  while (i >= 0 && IDENT_CHAR.test(text[i] as string)) i--;
  return text.slice(i + 1, end);
}

/** Index of the `)` matching the `(` at [open], or the end of text when unbalanced. */
function matchingParen(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return text.length;
}

function splitArgs(inner: string): { text: string; offset: number }[] {
  const parts: { text: string; offset: number }[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i <= inner.length; i++) {
    const c = inner[i];
    if (i === inner.length || (c === ',' && depth === 0)) {
      parts.push({ text: inner.slice(start, i), offset: start });
      start = i + 1;
    } else if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
  }
  return parts;
}

/** The value when [arg] consists only of adjacent string literals, else null. */
function literalValue(arg: string, absOffset: number, strings: Map<number, string>): string | null {
  // Backslash-newline continues a line, so it counts as whitespace here.
  const SPACE = String.raw`(?:\s|\\\r?\n)`;
  const leadMatch = new RegExp(`^${SPACE}*`).exec(arg);
  const lead = leadMatch ? leadMatch[0].length : 0;
  const trimmed = arg.slice(lead).replace(new RegExp(`${SPACE}+$`), '');
  if (trimmed === '' || !new RegExp(String.raw`^(?:*${SPACE}*)+$`).test(trimmed)) return null;
  const parts: string[] = [];
  let i = 0;
  while (i < trimmed.length) {
    if (trimmed[i] === STR_START) {
      const orig = strings.get(absOffset + lead + i);
      if (orig === undefined) return null;
      parts.push(decodeLiteral(orig));
      i += orig.length;
    } else i++;
  }
  return parts.join('');
}

/** Walk back over `.name`, `(...)` and `[...]` links so the line is that of the whole call expression. */
function callStart(text: string, nameStart: number): number {
  let pos = nameStart;
  for (;;) {
    let i = pos - 1;
    while (i >= 0 && /\s/.test(text[i] as string)) i--;
    if (i < 0 || text[i] !== '.') return pos;
    i--;
    while (i >= 0 && /\s/.test(text[i] as string)) i--;
    if (i < 0) return pos;
    const c = text[i] as string;
    if (c === ')' || c === ']') {
      let depth = 0;
      for (; i >= 0; i--) {
        const d = text[i];
        if (d === ')' || d === ']') depth++;
        else if (d === '(' || d === '[') {
          depth--;
          if (depth === 0) break;
        }
      }
      i--;
      while (i >= 0 && IDENT_CHAR.test(text[i] as string)) i--;
      pos = i + 1;
    } else if (IDENT_CHAR.test(c) || c === STR_FILL) {
      while (i >= 0 && (IDENT_CHAR.test(text[i] as string) || text[i] === STR_FILL || text[i] === STR_START)) i--;
      pos = i + 1;
    } else return pos;
  }
}

function computeLineStarts(source: string): number[] {
  const starts = [0];
  for (let i = 0; i < source.length; i++) if (source[i] === '\n') starts.push(i + 1);
  return starts;
}

function lineOf(starts: number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((starts[mid] as number) <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}
