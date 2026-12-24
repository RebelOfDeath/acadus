import { stripVerbatimRegions } from '../latex/LaTeXBindingParser';

/**
 * Finds the rules of a LaTeX text and the sentence each one belongs to. Offsets refer to the text as given. A
 * carriage return counts as white space, so a CRLF text works too. Kotlin: `engine/rules/RuleSentences.kt`.
 */
export interface TextSpan {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

export interface RuleComment {
  /** The rule as written after `acadus:holds`, trimmed. */
  readonly rule: string;
  /** Where the rule's text starts and ends. */
  readonly start: number;
  readonly end: number;
  /** Where the `%` is. */
  readonly commentStart: number;
  /** The comment stands behind text on its line, where it cannot be above a sentence. */
  readonly misplaced: boolean;
  /** The sentence below the comment. */
  readonly sentence: TextSpan | undefined;
}

const RULE_COMMENT = /^%+[ \t]*acadus:holds(?![A-Za-z0-9_])/;
const SPACE = /[ \t\r\n]/;
/** Commands that start a new block of text when they open a line. */
const BLOCK_COMMAND =
  /^\\(?:item|begin|end|part|chapter|section|subsection|subsubsection|paragraph|subparagraph|caption|bibliography)(?![A-Za-z])/;
/** Words whose full stop does not end a sentence. */
const ABBREVIATIONS = new Set(
  (
    'e.g i.e cf vs al fig figs eq eqs eqn sec secs tab tabs ref refs ch chap app approx resp ca dr prof mr mrs ' +
    'ms st vol pp alg thm no'
  ).split(' '),
);

function isSpace(char: string): boolean {
  return char !== '' && SPACE.test(char);
}

function lineEnd(text: string, at: number): number {
  const end = text.indexOf('\n', at);
  return end < 0 ? text.length : end;
}

/** The first offset at or after `at` that is no space, tab or carriage return. Stays on the line. */
function skipBlanks(text: string, at: number): number {
  let i = at;
  while (i < text.length && text.charAt(i) !== '\n' && isSpace(text.charAt(i))) i++;
  return i;
}

/** The offset of the first unescaped `%` in `[start, end)`, or -1. */
function commentIn(text: string, start: number, end: number): number {
  for (let i = start; i < end; i++) {
    const char = text.charAt(i);
    if (char === '\\') i++;
    else if (char === '%') return i;
  }
  return -1;
}

function endsWithAbbreviation(text: string, start: number, stop: number): boolean {
  let from = stop;
  while (from > start && /[A-Za-z.]/.test(text.charAt(from - 1))) from--;
  const word = text.slice(from, stop);
  if (word === 'no') return false; // "the answer is no." ends a sentence, "No. 5" does not
  if (/^[A-Z]$/.test(word)) return true; // an initial
  return ABBREVIATIONS.has(word.toLowerCase());
}

/**
 * Where the sentence that starts at `start` ends: after its full stop, question or exclamation mark (and closing
 * brackets or quotes), or before a blank line, a block command such as `\item` or `\end`, another rule, or after
 * the `\\` that ends a table row.
 */
function sentenceEnd(text: string, start: number): number {
  let last = start; // the end of the last text seen, so trailing space and comments stay outside
  let i = start;
  while (i < text.length) {
    const char = text.charAt(i);
    if (char === '\n') {
      const next = skipBlanks(text, i + 1);
      if (next >= text.length || text.charAt(next) === '\n') return last;
      const rest = text.slice(next, next + 40);
      if (BLOCK_COMMAND.test(rest) || RULE_COMMENT.test(rest)) return last;
      i = next;
    } else if (isSpace(char)) i++;
    else if (char === '%') i = lineEnd(text, i);
    else if (char === '\\') {
      const row = text.charAt(i + 1) === '\\';
      i = Math.min(i + 2, text.length);
      last = i;
      if (row) {
        const after = skipBlanks(text, i);
        if (after >= text.length || text.charAt(after) === '\n') return last;
      }
    } else if (char === '.' || char === '!' || char === '?') {
      let after = i + 1;
      while (after < text.length && `})]'"`.includes(text.charAt(after))) after++;
      const stops =
        (after >= text.length || isSpace(text.charAt(after))) &&
        !(char === '.' && endsWithAbbreviation(text, start, i));
      last = after;
      if (stops) {
        let next = after;
        while (next < text.length && isSpace(text.charAt(next))) next++;
        if (!/^\p{Ll}/u.test(text.slice(next, next + 2))) return last;
      }
      i = after;
    } else {
      i++;
      last = i;
    }
  }
  return last;
}

/** The start of the text at or below `at`, over comment lines, or `undefined` when a blank line or the end comes first. */
function textStart(text: string, at: number): number | undefined {
  let line = at;
  while (line < text.length) {
    const first = skipBlanks(text, line);
    if (first >= text.length || text.charAt(first) === '\n') return undefined;
    if (text.charAt(first) !== '%') return first;
    line = lineEnd(text, first) + 1;
  }
  return undefined;
}

/** The sentences of `text` between `from` and `to`, in order, without the comments between them. */
export function sentencesIn(text: string, from: number, to: number): TextSpan[] {
  const block = stripVerbatimRegions(text).slice(0, to);
  const spans: TextSpan[] = [];
  let at = from;
  while (at < to) {
    while (at < to && isSpace(block.charAt(at))) at++;
    if (at >= to) break;
    if (block.charAt(at) === '%') {
      at = lineEnd(block, at);
      continue;
    }
    const end = Math.max(sentenceEnd(block, at), at + 1);
    spans.push({ text: text.slice(at, end), start: at, end });
    at = end;
  }
  return spans;
}

/** Every rule in `text`, in order. Rules in verbatim text do not count. */
export function findRules(text: string): RuleComment[] {
  if (!text.includes('acadus:holds')) return [];
  const clean = stripVerbatimRegions(text);
  const rules: RuleComment[] = [];
  for (let line = 0; line < clean.length; line = lineEnd(clean, line) + 1) {
    const end = lineEnd(clean, line);
    const comment = commentIn(clean, line, end);
    if (comment < 0) continue;
    const match = RULE_COMMENT.exec(clean.slice(comment, end));
    if (!match) continue;
    let start = comment + match[0].length;
    let stop = end;
    while (start < stop && isSpace(clean.charAt(start))) start++;
    while (stop > start && isSpace(clean.charAt(stop - 1))) stop--;
    const misplaced = skipBlanks(clean, line) !== comment;
    const first = misplaced ? undefined : textStart(clean, end + 1);
    const last = first === undefined ? undefined : sentenceEnd(clean, first);
    rules.push({
      rule: clean.slice(start, stop),
      start,
      end: stop,
      commentStart: comment,
      misplaced,
      sentence:
        first === undefined || last === undefined
          ? undefined
          : { text: text.slice(first, last), start: first, end: last },
    });
  }
  return rules;
}

/** A sentence without comments and with single spaces: line breaks and comments do not count as a change of it. */
export function normalizeSentence(sentence: string): string {
  return sentence
    .split('\n')
    .map((line) => {
      const comment = commentIn(line, 0, line.length);
      return comment < 0 ? line : line.slice(0, comment);
    })
    .join(' ')
    .replace(/[ \t\r\n]+/g, ' ')
    .trim();
}
