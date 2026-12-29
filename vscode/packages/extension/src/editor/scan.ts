import { stripVerbatimRegions } from '@acadus/core';

/**
 * Where a manuscript binds an artifact: the figure comment `% acadus:figure id=<id>` or the macro
 * `\acadusvalue{<id>}` (ids of letters, digits and underscore). Offsets refer to the text that was scanned,
 * with its own line endings, so a CRLF document needs no conversion: the editor's `positionAt` and
 * `offsetAt` use the same text (decision L10).
 *
 * The scan is the editor's own, tied to the text that is on screen. The graph keeps its bindings from the
 * last rebuild, which lag behind typing; nothing here reads them.
 */
export interface BindingSpan {
  readonly kind: 'value' | 'figure';
  readonly id: string;
  /** First offset of the span: the `%` that starts the comment, or the backslash of the macro. */
  readonly start: number;
  /** Offset after the last character: the end of the comment's line, or the closing brace. */
  readonly end: number;
}

const FIGURE_COMMENT = /%[ \t]*acadus:figure[ \t]+id=([A-Za-z0-9_]+)/g;
const VALUE_MACRO = /(?<!\\)\\acadusvalue\s*\{([A-Za-z0-9_]+)\}/g;

/** Text above this length is not scanned: the editor would wait for it, and a manuscript is never this long. */
export const MAX_SCANNED_LENGTH = 4 * 1024 * 1024;

/** The line that holds `index`: the offset of its first character. */
function lineStartOf(text: string, index: number): number {
  return index === 0 ? 0 : text.lastIndexOf('\n', index - 1) + 1;
}

/** The end of the line that holds `index`, before its `\r` or `\n`. */
function lineEndOf(text: string, index: number): number {
  let end = text.indexOf('\n', index);
  if (end === -1) end = text.length;
  return end > 0 && text.charCodeAt(end - 1) === 13 ? end - 1 : end;
}

/**
 * The offset of the first `%` in `[from, to)` that starts a comment, or `-1`. A percent sign is escaped
 * (`\%`) when a run of backslashes of odd length stands before it.
 */
export function commentStartIn(text: string, from: number, to: number): number {
  let backslashes = 0;
  for (let i = from; i < to; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 92) {
      backslashes += 1;
      continue;
    }
    if (code === 37 && backslashes % 2 === 0) return i;
    backslashes = 0;
  }
  return -1;
}

/**
 * Every binding in `text`, in document order. Text inside `verbatim`, `lstlisting` and `minted`
 * environments is skipped, and so is a macro that sits in a comment: those are not commands to LaTeX. A
 * figure comment counts only when its `%` is a real comment start.
 */
export function scanBindings(text: string): BindingSpan[] {
  if (text.length === 0 || text.length > MAX_SCANNED_LENGTH) return [];
  // Cheap exit for the many documents that hold nothing: both forms contain this word.
  if (!text.includes('acadus')) return [];
  const cleaned = text.includes('\\begin{') ? stripVerbatimRegions(text) : text;
  const spans: BindingSpan[] = [];

  for (const match of cleaned.matchAll(FIGURE_COMMENT)) {
    const lineStart = lineStartOf(cleaned, match.index);
    const start = commentStartIn(cleaned, lineStart, match.index + 1);
    if (start === -1) continue;
    spans.push({
      kind: 'figure',
      id: match[1] as string,
      start,
      end: lineEndOf(cleaned, match.index),
    });
  }
  for (const match of cleaned.matchAll(VALUE_MACRO)) {
    const lineStart = lineStartOf(cleaned, match.index);
    if (commentStartIn(cleaned, lineStart, match.index) !== -1) continue;
    spans.push({
      kind: 'value',
      id: match[1] as string,
      start: match.index,
      end: match.index + match[0].length,
    });
  }
  return spans.sort((a, b) => a.start - b.start);
}

/** The binding at an offset: the span that contains it, with the end counting as inside. */
export function bindingAt(spans: readonly BindingSpan[], offset: number): BindingSpan | undefined {
  return spans.find((span) => offset >= span.start && offset <= span.end);
}

/**
 * The bindings of one line, as the Kotlin actions match them on the caret line: the figure comment first,
 * then the macro. `line` is the text of the line.
 */
export function bindingsOnLine(line: string): BindingSpan[] {
  return scanBindings(line);
}

/** The first binding on a line, figure comment before macro (Kotlin: `FIGURE_COMMENT.find ?: VALUE_MACRO.find`). */
export function firstBindingOnLine(line: string): BindingSpan | undefined {
  const spans = bindingsOnLine(line);
  return spans.find((span) => span.kind === 'figure') ?? spans[0];
}

const INCLUDEGRAPHICS = /\\includegraphics(?:<[^<>]*>)?(\[.*?])?\{.*?}/;

/** Whether a line holds `\includegraphics`, the condition of Bind as Figure (MAN-28). */
export function lineHasIncludegraphics(line: string): boolean {
  return INCLUDEGRAPHICS.test(line);
}
