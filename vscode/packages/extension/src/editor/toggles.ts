/**
 * The four formatting toggles as pure functions over text and offsets (parity items MAN-29, MAN-30, ACT-32
 * to ACT-35). Kotlin: `actions/LatexInlineStyleAction.kt`, `actions/LinkToggleAction.kt` and
 * `actions/LatexBraceUtils.kt`. Offsets are UTF-16 offsets into the text given; the editor glue converts
 * them to positions, so a CRLF document works as it is (decision L10).
 *
 * Quirks of the Kotlin code that are kept: the first rule also fires for a selection such as
 * `\textbf{a} b \textbf{c}`, and only the innermost brace group counts (escaped braces and comments are not
 * treated specially), so a caret inside `\emph{..}` inside `\textbf{..}` wraps again.
 */

/** A selection as offsets, `start <= end`. A caret has `start === end`. */
export interface OffsetSelection {
  readonly start: number;
  readonly end: number;
}

/** One replacement against the original text. */
export interface ToggleEdit {
  readonly start: number;
  readonly end: number;
  readonly newText: string;
}

/**
 * What a toggle does to one selection: the edits (offsets in the original text, not overlapping), and the
 * selection afterwards in the coordinates of the text after only these edits.
 */
export interface ToggleResult {
  readonly edits: readonly ToggleEdit[];
  readonly selection: OffsetSelection;
}

/** The style commands: bold, italic and underline. */
export type StyleCommand = 'textbf' | 'textit' | 'underline';

/**
 * The innermost group that contains `start`: scanning backwards for the nearest `{` that no `}` after it has
 * closed. `undefined` when `start` is not inside braces.
 */
export function findEnclosingOpenBrace(text: string, start: number): number | undefined {
  let depth = 0;
  for (let i = start - 1; i >= 0; i -= 1) {
    const ch = text.charCodeAt(i);
    if (ch === 125) depth += 1;
    else if (ch === 123) {
      if (depth === 0) return i;
      depth -= 1;
    }
  }
  return undefined;
}

/** The `}` that closes the `{` at `openBraceIndex`, scanning forwards, or `undefined`. */
export function findMatchingBrace(text: string, openBraceIndex: number): number | undefined {
  let depth = 1;
  for (let j = openBraceIndex + 1; j < text.length; j += 1) {
    const ch = text.charCodeAt(j);
    if (ch === 123) depth += 1;
    else if (ch === 125) {
      depth -= 1;
      if (depth === 0) return j;
    }
  }
  return undefined;
}

/**
 * The group `\cmd{...}` that directly encloses `start` and whose closing brace is at or after `end`:
 * the offset where `\cmd{` begins and the offset of its `}`.
 */
function findEnclosingWrap(
  text: string,
  start: number,
  end: number,
  prefix: string,
): { prefixStart: number; close: number } | undefined {
  const openBrace = findEnclosingOpenBrace(text, start);
  if (openBrace === undefined) return undefined;
  const prefixStart = openBrace - prefix.length + 1;
  if (prefixStart < 0 || text.slice(prefixStart, openBrace + 1) !== prefix) return undefined;
  const close = findMatchingBrace(text, openBrace);
  return close !== undefined && close >= end ? { prefixStart, close } : undefined;
}

/** Wrap, unwrap or insert `\cmd{...}` for one selection (MAN-29). */
export function toggleStyle(
  text: string,
  selection: OffsetSelection,
  command: StyleCommand,
): ToggleResult {
  const { start, end } = selection;
  const prefix = `\\${command}{`;
  const hasSelection = end > start;
  const selected = text.slice(start, end);

  // The selection is a whole `\cmd{...}`.
  if (
    hasSelection &&
    selected.startsWith(prefix) &&
    selected.endsWith('}') &&
    selected.length >= prefix.length + 1
  ) {
    const inner = selected.slice(prefix.length, selected.length - 1);
    return {
      edits: [{ start, end, newText: inner }],
      selection: { start, end: start + inner.length },
    };
  }

  // The selection or the caret is inside `\cmd{...}`: remove that wrap, never nest another.
  const enclosing = findEnclosingWrap(text, start, end, prefix);
  if (enclosing) {
    return {
      edits: [
        { start: enclosing.prefixStart, end: enclosing.prefixStart + prefix.length, newText: '' },
        { start: enclosing.close, end: enclosing.close + 1, newText: '' },
      ],
      selection: { start: start - prefix.length, end: end - prefix.length },
    };
  }

  if (!hasSelection) {
    return {
      edits: [{ start, end: start, newText: `${prefix}}` }],
      selection: { start: start + prefix.length, end: start + prefix.length },
    };
  }

  return {
    edits: [{ start, end, newText: `${prefix}${selected}}` }],
    selection: { start: start + prefix.length, end: start + prefix.length + selected.length },
  };
}

const HREF_PREFIX = /\\href\{[^{}]*\}\{$/;
const HREF_WHOLE = /^\\href\{[^{}]*\}\{(.*)\}$/s;
/** How far back from the enclosing brace the `\href{url}{` prefix is looked for. */
export const LINK_LOOKBACK = 2000;

function findEnclosingLink(
  text: string,
  start: number,
  end: number,
): { prefixStart: number; openBrace: number; close: number } | undefined {
  const openBrace = findEnclosingOpenBrace(text, start);
  if (openBrace === undefined) return undefined;
  const lookbackStart = Math.max(0, openBrace + 1 - LINK_LOOKBACK);
  const prefixMatch = HREF_PREFIX.exec(text.slice(lookbackStart, openBrace + 1));
  if (!prefixMatch) return undefined;
  const close = findMatchingBrace(text, openBrace);
  if (close === undefined || close < end) return undefined;
  return { prefixStart: lookbackStart + prefixMatch.index, openBrace, close };
}

/** The result of the link toggle: a change, or a request for the URL that the caller asks for. */
export type LinkToggle = ToggleResult | { readonly needsUrl: true };

/** Whether a link toggle result asks for a URL first. */
export function needsUrl(result: LinkToggle): result is { readonly needsUrl: true } {
  return 'needsUrl' in result;
}

/**
 * Wrap the selection in `\href{url}{text}`, or unwrap (MAN-30). With `url` unset, a selection that has to
 * be wrapped answers `{ needsUrl: true }` so the caller can ask once and call again.
 */
export function toggleLink(
  text: string,
  selection: OffsetSelection,
  url: string | undefined,
): LinkToggle {
  const { start, end } = selection;
  const hasSelection = end > start;
  const selected = text.slice(start, end);

  if (hasSelection) {
    const whole = HREF_WHOLE.exec(selected);
    if (whole) {
      const inner = whole[1] as string;
      return {
        edits: [{ start, end, newText: inner }],
        selection: { start, end: start + inner.length },
      };
    }
  }

  const enclosing = findEnclosingLink(text, start, end);
  if (enclosing) {
    const shift = enclosing.openBrace + 1 - enclosing.prefixStart;
    return {
      edits: [
        { start: enclosing.prefixStart, end: enclosing.openBrace + 1, newText: '' },
        { start: enclosing.close, end: enclosing.close + 1, newText: '' },
      ],
      selection: { start: start - shift, end: end - shift },
    };
  }

  if (url === undefined) return { needsUrl: true };

  if (!hasSelection) {
    const insertion = `\\href{${url}}{}`;
    const caret = start + insertion.length - 1;
    return {
      edits: [{ start, end: start, newText: insertion }],
      selection: { start: caret, end: caret },
    };
  }
  const opening = `\\href{${url}}{`;
  return {
    edits: [{ start, end, newText: `${opening}${selected}}` }],
    selection: { start: start + opening.length, end: start + opening.length + selected.length },
  };
}

/** What a toggle over several selections does: the edits to apply together and the selections afterwards. */
export interface MultiToggle {
  /** Every kept result's edits, sorted, not overlapping. */
  readonly edits: readonly ToggleEdit[];
  /** In the order of the input selections. A selection that was left alone is `undefined`. */
  readonly selections: readonly (OffsetSelection | undefined)[];
}

/** The offsets that a result's edits cover: from the first edit's start to the last edit's end. */
function spanOf(result: ToggleResult): { start: number; end: number } {
  return {
    start: Math.min(...result.edits.map((edit) => edit.start)),
    end: Math.max(...result.edits.map((edit) => edit.end)),
  };
}

function netChange(edits: readonly ToggleEdit[]): number {
  return edits.reduce((sum, edit) => sum + edit.newText.length - (edit.end - edit.start), 0);
}

/**
 * Combine the results of several selections (multi-cursor extension of MAN-29). A selection whose edits
 * touch those of an earlier selection (two carets in the same group) is left alone, so no edit is applied
 * twice and no two edits overlap. The selection after the toggle of each kept one is shifted by the net
 * change of the kept results before it.
 */
export function combineToggles(results: readonly (ToggleResult | undefined)[]): MultiToggle {
  const kept: { start: number; end: number; result: ToggleResult; index: number }[] = [];
  results.forEach((result, index) => {
    if (!result || result.edits.length === 0) return;
    const span = spanOf(result);
    const clashes = kept.some(
      (other) =>
        (span.start < other.end && other.start < span.end) ||
        (span.start === other.start && span.end === other.end),
    );
    if (!clashes) kept.push({ ...span, result, index });
  });
  kept.sort((a, b) => a.start - b.start);

  const selections: (OffsetSelection | undefined)[] = results.map(() => undefined);
  let delta = 0;
  for (const entry of kept) {
    const { selection } = entry.result;
    selections[entry.index] = { start: selection.start + delta, end: selection.end + delta };
    delta += netChange(entry.result.edits);
  }
  const edits = kept
    .flatMap((entry) => entry.result.edits)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  return { edits, selections };
}
