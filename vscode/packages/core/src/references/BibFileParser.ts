import type { BibEntry } from '../model/zotero';

/**
 * Whole-entry (not field-level) `.bib` parsing and splicing. Acadus only touches the exact block it wrote
 * for a tracked reference, so every other entry, including one with BibTeX syntax this parser does not
 * understand, round-trips byte for byte instead of risking corruption from a partial re-serialization.
 * Kotlin: `BibFileParser`.
 *
 * The scan is the Kotlin one: from `@` to the next `{` and on to the matching `}` by brace depth, with no
 * handling of braces in quoted strings or escaped braces, and it stops at the first unmatched brace.
 */

/** Every `@type{key, ...}` block of `text`. `@comment`, `@string` and `@preamble` blocks are skipped. */
export function parseBibEntries(text: string): BibEntry[] {
  const entries: BibEntry[] = [];
  let i = 0;
  while (i < text.length) {
    const at = text.indexOf('@', i);
    if (at === -1) break;

    const braceStart = text.indexOf('{', at);
    if (braceStart === -1) break;
    const type = text.slice(at + 1, braceStart).trim();

    const braceEnd = findMatchingBrace(text, braceStart);
    if (braceEnd === -1) break;

    const lowered = type.toLowerCase();
    if (lowered !== 'comment' && lowered !== 'string' && lowered !== 'preamble') {
      const body = text.slice(braceStart + 1, braceEnd);
      const comma = body.indexOf(',');
      const citeKey = (comma < 0 ? body : body.slice(0, comma)).trim();
      if (citeKey !== '') {
        entries.push({ type, citeKey, rawText: text.slice(at, braceEnd + 1) });
      }
    }
    i = braceEnd + 1;
  }
  return entries;
}

/** Append `entryText` at the end of `text`, after one blank line. An empty file becomes `entry\n`. */
export function insertBibEntry(text: string, entryText: string): string {
  const trimmed = text.trimEnd();
  return trimmed === '' ? `${entryText.trim()}\n` : `${trimmed}\n\n${entryText.trim()}\n`;
}

/**
 * Remove the first entry with `citeKey` and the run of `\n` and `\r` after it. `text` comes back unchanged
 * when the key is absent. A removed first entry also drops the leading newlines.
 */
export function removeBibEntry(text: string, citeKey: string): string {
  const entry = parseBibEntries(text).find((e) => e.citeKey === citeKey);
  if (!entry) return text;
  const start = text.indexOf(entry.rawText);
  if (start === -1) return text;
  let end = start + entry.rawText.length;
  // Absorb the blank-line separator so repeated add and remove does not accumulate blank lines.
  while (end < text.length && (text[end] === '\n' || text[end] === '\r')) end += 1;
  const result = text.slice(0, start) + text.slice(end);
  return start === 0 ? result.replace(/^[\n\r]+/, '') : result;
}

/** Replace the first entry with `citeKey` by `newEntryText` (trimmed) in place. Unchanged when the key is absent. */
export function replaceBibEntry(text: string, citeKey: string, newEntryText: string): string {
  const entry = parseBibEntries(text).find((e) => e.citeKey === citeKey);
  if (!entry) return text;
  const start = text.indexOf(entry.rawText);
  if (start === -1) return text;
  return text.slice(0, start) + newEntryText.trim() + text.slice(start + entry.rawText.length);
}

function findMatchingBrace(text: string, openIndex: number): number {
  let depth = 0;
  for (let idx = openIndex; idx < text.length; idx += 1) {
    const ch = text[idx];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return idx;
    }
  }
  return -1;
}
