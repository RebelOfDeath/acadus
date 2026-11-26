import type {
  ReviewFile,
  ReviewFileDecision,
  ReviewHunk,
  ReviewRequest,
  ReviewResult,
} from '@acadus/core';
import type {
  DiffBlock,
  FileState,
  LineEnding,
  LineView,
  ReviewFileKind,
  ReviewFileView,
} from '@acadus/webview-ui/src/review/protocol';
import {
  applyAll,
  applyHunks,
  diffTexts,
  lineTerminator,
  lineText,
  looksBinary,
  splitLines,
  type HunkRange,
  type TextDiff,
} from './hunks';

/** Unchanged lines shown above and below a hunk. */
export const CONTEXT_LINES = 3;
/** Lines of one side of a hunk sent to the webview before the rest is requested. */
export const MAX_CHANGE_LINES = 600;
/** Lines of an added or removed file sent to the webview before the rest is requested. */
export const MAX_WHOLE_LINES = 2000;
/** Lines of an unchanged run revealed by one request. */
export const MAX_EXPAND_LINES = 1000;
/** The most lines of an added or removed file that a request reveals. */
export const MAX_WHOLE_EXPAND_LINES = 20_000;

interface Entry {
  file: ReviewFile;
  kind: ReviewFileKind;
  diff?: TextDiff;
  accepted: boolean[];
  whole: boolean;
}

/** The plugin's list prefixes (`PartialAcceptDiffPanel`): `[+]` new, `[-]` removed, `[~]` modified. */
export function prefixFor(file: ReviewFile): string {
  if (file.current === null) return '[+]';
  if (file.incoming === null) return '[-]';
  return '[~]';
}

function classify(file: ReviewFile): ReviewFileKind {
  const { current, incoming } = file;
  if (current === null && incoming === null) return 'identical';
  if ((current !== null && looksBinary(current)) || (incoming !== null && looksBinary(incoming))) {
    return 'binary';
  }
  if (current === null) return 'added';
  if (incoming === null) return 'removed';
  return current === incoming ? 'identical' : 'modified';
}

function endingName(terminator: string): LineEnding {
  switch (terminator) {
    case '\r\n':
      return 'CRLF';
    case '\r':
      return 'CR';
    case '\n':
      return 'LF';
    default:
      return 'none';
  }
}

/** The line ending that most lines of the text use (LF for a text without any). */
export function dominantEnding(lines: readonly string[]): LineEnding {
  let lf = 0;
  let crlf = 0;
  let cr = 0;
  for (const line of lines) {
    const terminator = lineTerminator(line);
    if (terminator === '\n') lf++;
    else if (terminator === '\r\n') crlf++;
    else if (terminator === '\r') cr++;
  }
  if (crlf > lf && crlf >= cr) return 'CRLF';
  if (cr > lf && cr > crlf) return 'CR';
  return 'LF';
}

function lineView(line: string, dominant: LineEnding): LineView {
  const ending = endingName(lineTerminator(line));
  const view: LineView = { t: lineText(line) };
  if (ending === 'none' || ending !== dominant) view.e = ending;
  return view;
}

function views(
  lines: readonly string[],
  from: number,
  to: number,
  dominant: LineEnding,
): LineView[] {
  const out: LineView[] = [];
  for (let i = from; i < to; i++) out.push(lineView(lines[i] as string, dominant));
  return out;
}

/** What the user has chosen in one review, and what that makes of each file. Holds no UI and no editor API. */
export class ReviewSession {
  private readonly entries: Entry[];
  private cachedViews: ReviewFileView[] | undefined;

  constructor(readonly request: ReviewRequest) {
    this.entries = request.files.map((file) => {
      const kind = classify(file);
      const entry: Entry = { file, kind, accepted: [], whole: false };
      if (kind === 'modified') {
        entry.diff = diffTexts(file.current as string, file.incoming as string);
        entry.accepted = entry.diff.hunks.map(() => false);
      }
      return entry;
    });
  }

  /** Number of files. */
  get fileCount(): number {
    return this.entries.length;
  }

  hunkCount(file: number): number {
    return this.entries[file]?.diff?.hunks.length ?? 0;
  }

  kindOf(file: number): ReviewFileKind | undefined {
    return this.entries[file]?.kind;
  }

  /** The current choices, one entry per file. */
  state(): FileState[] {
    return this.entries.map((entry) => ({ hunks: [...entry.accepted], whole: entry.whole }));
  }

  /**
   * Adopt choices sent by the webview. Entries that do not fit a file (wrong length, wrong type) are
   * ignored, so a stale or malformed message cannot accept anything that was not offered.
   */
  adopt(state: unknown): void {
    if (!Array.isArray(state)) return;
    this.entries.forEach((entry, index) => {
      const incoming = (state as unknown[])[index] as Partial<FileState> | undefined;
      if (!incoming || typeof incoming !== 'object') return;
      if (entry.kind === 'modified') {
        const hunks = incoming.hunks;
        if (Array.isArray(hunks) && hunks.length === entry.accepted.length) {
          entry.accepted = hunks.map((flag) => flag === true);
        }
      } else if (entry.kind === 'added' || entry.kind === 'removed') {
        entry.whole = incoming.whole === true;
      }
    });
  }

  setHunk(file: number, hunk: number, accepted: boolean): void {
    const entry = this.entries[file];
    if (entry && hunk >= 0 && hunk < entry.accepted.length) entry.accepted[hunk] = accepted;
  }

  /** Accept or reject everything in one file (all hunks, or the checkbox of an added or removed file). */
  setFile(file: number, accepted: boolean): void {
    const entry = this.entries[file];
    if (!entry) return;
    if (entry.kind === 'modified') entry.accepted = entry.accepted.map(() => accepted);
    else if (entry.kind === 'added' || entry.kind === 'removed') entry.whole = accepted;
  }

  /** Accept or reject everything in every file that can be reviewed. */
  setAll(accepted: boolean): void {
    for (let i = 0; i < this.entries.length; i++) this.setFile(i, accepted);
  }

  /** How many choices are accepted and how many exist, over all files. */
  counts(): { accepted: number; total: number } {
    let accepted = 0;
    let total = 0;
    for (const entry of this.entries) {
      if (entry.kind === 'modified') {
        total += entry.accepted.length;
        accepted += entry.accepted.filter(Boolean).length;
      } else if (entry.kind === 'added' || entry.kind === 'removed') {
        total += 1;
        if (entry.whole) accepted += 1;
      }
    }
    return { accepted, total };
  }

  /**
   * The result to hand back to the caller (`Prompts.review`). A file the user never touched has all flags off
   * and so keeps its current content, as in the plugin. Nothing is written here.
   */
  result(): ReviewResult {
    return { files: this.entries.map((entry) => this.decide(entry)) };
  }

  private decide(entry: Entry): ReviewFileDecision {
    const { file } = entry;
    switch (entry.kind) {
      case 'added':
        return {
          path: file.path,
          content: entry.whole ? file.incoming : null,
          hunks: [],
          accepted: entry.whole,
        };
      case 'removed':
        return {
          path: file.path,
          content: entry.whole ? null : file.current,
          hunks: [],
          accepted: entry.whole,
        };
      case 'modified': {
        const diff = entry.diff as TextDiff;
        const everything = entry.accepted.length > 0 && entry.accepted.every(Boolean);
        const nothing = !entry.accepted.some(Boolean);
        const content = everything
          ? applyAll(diff, true)
          : nothing
            ? (file.current as string)
            : applyHunks(diff, entry.accepted);
        const hunks: ReviewHunk[] = diff.hunks.map((hunk) => ({
          index: hunk.index,
          currentStartLine: hunk.currentStart + 1,
          currentLineCount: hunk.currentCount,
          incomingStartLine: hunk.incomingStart + 1,
          incomingLineCount: hunk.incomingCount,
          accepted: entry.accepted[hunk.index] === true,
        }));
        return { path: file.path, content, hunks, accepted: content !== file.current };
      }
      case 'identical':
      case 'binary':
        return { path: file.path, content: file.current, hunks: [], accepted: false };
    }
  }

  /** The files as the webview shows them. Built once. */
  fileViews(): ReviewFileView[] {
    this.cachedViews ??= this.entries.map((entry, id) => this.view(entry, id));
    return this.cachedViews;
  }

  private view(entry: Entry, id: number): ReviewFileView {
    const { file, kind } = entry;
    const currentLines = file.current === null ? [] : splitLines(file.current);
    const incomingLines = file.incoming === null ? [] : splitLines(file.incoming);
    const base: ReviewFileView = {
      id,
      path: file.path,
      kind,
      prefix: kind === 'identical' || kind === 'binary' ? '' : prefixFor(file),
      currentLineCount: currentLines.length,
      incomingLineCount: incomingLines.length,
      hunkCount: entry.diff?.hunks.length ?? 0,
      coarse: entry.diff?.coarse ?? false,
      blocks: [],
    };
    if (kind === 'added' || kind === 'removed') {
      const lines = kind === 'added' ? incomingLines : currentLines;
      const dominant = dominantEnding(lines);
      base.whole = {
        label: kind === 'added' ? 'Add this file' : 'Delete this file',
        lines: views(lines, 0, Math.min(lines.length, MAX_WHOLE_LINES), dominant),
        more: Math.max(0, lines.length - MAX_WHOLE_LINES),
      };
      return base;
    }
    if (kind !== 'modified' || !entry.diff) return base;

    const currentEnding = dominantEnding(currentLines);
    const incomingEnding = dominantEnding(incomingLines);
    if (currentEnding !== incomingEnding) {
      base.endings = { current: currentEnding, incoming: incomingEnding };
    }
    base.blocks = buildBlocks(entry.diff, currentEnding, incomingEnding);
    return base;
  }

  /** The unchanged run that starts at the 1-based line `currentStart`, up to `MAX_EXPAND_LINES` of it. */
  expand(
    file: number,
    currentStart: number,
    count: number,
  ): { lines: LineView[]; remaining: number } | undefined {
    const diff = this.entries[file]?.diff;
    if (!diff || !Number.isInteger(currentStart) || !Number.isInteger(count)) return undefined;
    const from = currentStart - 1;
    if (from < 0 || count < 1 || from + count > diff.currentLines.length) return undefined;
    const take = Math.min(count, MAX_EXPAND_LINES);
    return {
      lines: views(diff.currentLines, from, from + take, dominantEnding(diff.currentLines)),
      remaining: count - take,
    };
  }

  /** Every line of both sides of one hunk. */
  expandChange(
    file: number,
    hunk: number,
  ): { current: LineView[]; incoming: LineView[] } | undefined {
    const diff = this.entries[file]?.diff;
    const range = diff?.hunks[hunk];
    if (!diff || !range) return undefined;
    return {
      current: views(
        diff.currentLines,
        range.currentStart,
        range.currentStart + range.currentCount,
        dominantEnding(diff.currentLines),
      ),
      incoming: views(
        diff.incomingLines,
        range.incomingStart,
        range.incomingStart + range.incomingCount,
        dominantEnding(diff.incomingLines),
      ),
    };
  }

  /** Up to `MAX_WHOLE_EXPAND_LINES` lines of an added or removed file. */
  expandWhole(file: number): { lines: LineView[]; more: number } | undefined {
    const entry = this.entries[file];
    if (!entry || (entry.kind !== 'added' && entry.kind !== 'removed')) return undefined;
    const text = entry.kind === 'added' ? entry.file.incoming : entry.file.current;
    const lines = splitLines(text ?? '');
    const take = Math.min(lines.length, MAX_WHOLE_EXPAND_LINES);
    return { lines: views(lines, 0, take, dominantEnding(lines)), more: lines.length - take };
  }
}

function buildBlocks(
  diff: TextDiff,
  currentEnding: LineEnding,
  incomingEnding: LineEnding,
): DiffBlock[] {
  const blocks: DiffBlock[] = [];
  const { currentLines, incomingLines, hunks } = diff;

  const equalRun = (
    current: number,
    incoming: number,
    length: number,
    first: boolean,
    last: boolean,
  ): void => {
    if (length <= 0) return;
    const before = first ? 0 : CONTEXT_LINES;
    const after = last ? 0 : CONTEXT_LINES;
    // Keep a run whole when hiding would save fewer than two lines.
    if (length <= before + after + 1) {
      blocks.push({
        kind: 'equal',
        currentStart: current + 1,
        incomingStart: incoming + 1,
        lines: views(currentLines, current, current + length, currentEnding),
      });
      return;
    }
    if (before > 0) {
      blocks.push({
        kind: 'equal',
        currentStart: current + 1,
        incomingStart: incoming + 1,
        lines: views(currentLines, current, current + before, currentEnding),
      });
    }
    blocks.push({
      kind: 'hidden',
      currentStart: current + before + 1,
      incomingStart: incoming + before + 1,
      count: length - before - after,
    });
    if (after > 0) {
      blocks.push({
        kind: 'equal',
        currentStart: current + length - after + 1,
        incomingStart: incoming + length - after + 1,
        lines: views(currentLines, current + length - after, current + length, currentEnding),
      });
    }
  };

  let current = 0;
  let incoming = 0;
  hunks.forEach((hunk: HunkRange, i) => {
    equalRun(current, incoming, hunk.currentStart - current, i === 0, false);
    const shownCurrent = Math.min(hunk.currentCount, MAX_CHANGE_LINES);
    const shownIncoming = Math.min(hunk.incomingCount, MAX_CHANGE_LINES);
    blocks.push({
      kind: 'change',
      hunk: hunk.index,
      currentStart: hunk.currentStart + 1,
      incomingStart: hunk.incomingStart + 1,
      current: views(
        currentLines,
        hunk.currentStart,
        hunk.currentStart + shownCurrent,
        currentEnding,
      ),
      incoming: views(
        incomingLines,
        hunk.incomingStart,
        hunk.incomingStart + shownIncoming,
        incomingEnding,
      ),
      moreCurrent: hunk.currentCount - shownCurrent,
      moreIncoming: hunk.incomingCount - shownIncoming,
      eolOnly: isEolOnly(currentLines, incomingLines, hunk),
    });
    current = hunk.currentStart + hunk.currentCount;
    incoming = hunk.incomingStart + hunk.incomingCount;
  });
  equalRun(current, incoming, currentLines.length - current, hunks.length === 0, true);
  return blocks;
}

function isEolOnly(
  current: readonly string[],
  incoming: readonly string[],
  hunk: HunkRange,
): boolean {
  if (hunk.currentCount !== hunk.incomingCount || hunk.currentCount === 0) return false;
  for (let i = 0; i < hunk.currentCount; i++) {
    const a = current[hunk.currentStart + i] as string;
    const b = incoming[hunk.incomingStart + i] as string;
    if (lineText(a) !== lineText(b)) return false;
  }
  return true;
}
