import type { DiffBlock, FileState, LineView, ReviewFileView } from './protocol';

/** A place the keyboard can move to: one hunk of a modified file, or an added or removed file as a whole. */
export interface Cursor {
  file: number;
  hunk: number;
}

/** Every stop of the keyboard navigation, in file and hunk order. */
export function cursors(files: readonly ReviewFileView[]): Cursor[] {
  const out: Cursor[] = [];
  for (const file of files) {
    if (file.kind === 'modified') {
      for (let hunk = 0; hunk < file.hunkCount; hunk++) out.push({ file: file.id, hunk });
    } else if (file.kind === 'added' || file.kind === 'removed') {
      out.push({ file: file.id, hunk: 0 });
    }
  }
  return out;
}

/**
 * The stop after (`direction` 1) or before (-1) `from`, wrapping around at the ends. Without a current stop
 * the first or the last one. `undefined` when there is nothing to stop at.
 */
export function moveCursor(
  files: readonly ReviewFileView[],
  from: Cursor | undefined,
  direction: 1 | -1,
): Cursor | undefined {
  const all = cursors(files);
  if (all.length === 0) return undefined;
  const at = from ? all.findIndex((c) => c.file === from.file && c.hunk === from.hunk) : -1;
  if (at < 0) {
    // A cursor inside a file that has no stops (identical, binary) moves to the nearest stop in that direction.
    if (from) {
      const candidates = direction === 1 ? all : [...all].reverse();
      const found = candidates.find((c) =>
        direction === 1 ? c.file > from.file : c.file < from.file,
      );
      if (found) return found;
    }
    return direction === 1 ? all[0] : all[all.length - 1];
  }
  return all[(at + direction + all.length) % all.length];
}

/** The first stop of a file, or `undefined` when it has none. */
export function firstCursorOf(files: readonly ReviewFileView[], file: number): Cursor | undefined {
  return cursors(files).find((c) => c.file === file);
}

/** A copy of `state` with one hunk set. */
export function withHunk(
  state: readonly FileState[],
  file: number,
  hunk: number,
  accepted: boolean,
): FileState[] {
  return state.map((entry, index) =>
    index === file && hunk >= 0 && hunk < entry.hunks.length
      ? { ...entry, hunks: entry.hunks.map((flag, i) => (i === hunk ? accepted : flag)) }
      : entry,
  );
}

/** A copy of `state` with one stop set: a hunk of a modified file, or the box of an added or removed file. */
export function withStop(
  files: readonly ReviewFileView[],
  state: readonly FileState[],
  stop: Cursor,
  accepted: boolean,
): FileState[] {
  const file = files[stop.file];
  if (!file) return [...state];
  if (file.kind === 'modified') return withHunk(state, stop.file, stop.hunk, accepted);
  if (file.kind === 'added' || file.kind === 'removed') {
    return state.map((entry, index) =>
      index === stop.file ? { ...entry, whole: accepted } : entry,
    );
  }
  return [...state];
}

/** A copy of `state` with everything in one file set. */
export function withFile(
  files: readonly ReviewFileView[],
  state: readonly FileState[],
  file: number,
  accepted: boolean,
): FileState[] {
  const view = files[file];
  if (!view) return [...state];
  return state.map((entry, index) => {
    if (index !== file) return entry;
    if (view.kind === 'modified') return { ...entry, hunks: entry.hunks.map(() => accepted) };
    if (view.kind === 'added' || view.kind === 'removed') return { ...entry, whole: accepted };
    return entry;
  });
}

/** A copy of `state` with everything set. */
export function withAll(
  files: readonly ReviewFileView[],
  state: readonly FileState[],
  accepted: boolean,
): FileState[] {
  let next = [...state];
  for (const file of files) next = withFile(files, next, file.id, accepted);
  return next;
}

/** How many choices of one file are accepted and how many there are. */
export function fileCounts(
  file: ReviewFileView,
  state: FileState | undefined,
): { accepted: number; total: number } {
  if (!state) return { accepted: 0, total: 0 };
  if (file.kind === 'modified') {
    return { accepted: state.hunks.filter(Boolean).length, total: state.hunks.length };
  }
  if (file.kind === 'added' || file.kind === 'removed')
    return { accepted: state.whole ? 1 : 0, total: 1 };
  return { accepted: 0, total: 0 };
}

/** Totals over all files. */
export function totalCounts(
  files: readonly ReviewFileView[],
  state: readonly FileState[],
): { accepted: number; total: number } {
  let accepted = 0;
  let total = 0;
  for (const file of files) {
    const counts = fileCounts(file, state[file.id]);
    accepted += counts.accepted;
    total += counts.total;
  }
  return { accepted, total };
}

/** Replace the hidden run that starts at `currentStart` by the lines the host sent, keeping what remains hidden. */
export function expandHidden(
  file: ReviewFileView,
  currentStart: number,
  lines: readonly LineView[],
  remaining: number,
): ReviewFileView {
  const blocks: DiffBlock[] = [];
  for (const block of file.blocks) {
    if (block.kind === 'hidden' && block.currentStart === currentStart) {
      blocks.push({
        kind: 'equal',
        currentStart: block.currentStart,
        incomingStart: block.incomingStart,
        lines: [...lines],
      });
      if (remaining > 0) {
        blocks.push({
          kind: 'hidden',
          currentStart: block.currentStart + lines.length,
          incomingStart: block.incomingStart + lines.length,
          count: remaining,
        });
      }
    } else {
      blocks.push(block);
    }
  }
  return { ...file, blocks };
}

/** Replace a hunk that was sent in part by the whole hunk. */
export function expandChangeBlock(
  file: ReviewFileView,
  hunk: number,
  current: readonly LineView[],
  incoming: readonly LineView[],
): ReviewFileView {
  return {
    ...file,
    blocks: file.blocks.map((block) =>
      block.kind === 'change' && block.hunk === hunk
        ? {
            ...block,
            current: [...current],
            incoming: [...incoming],
            moreCurrent: 0,
            moreIncoming: 0,
          }
        : block,
    ),
  };
}

/** The index of the file after a move by `delta` within the list, clamped. */
export function clampFile(files: readonly ReviewFileView[], index: number): number {
  return Math.max(0, Math.min(files.length - 1, index));
}

/** Split a path into folder (with the trailing slash) and file name. */
export function splitPath(path: string): { dir: string; name: string } {
  const slash = path.lastIndexOf('/');
  return slash < 0
    ? { dir: '', name: path }
    : { dir: path.slice(0, slash + 1), name: path.slice(slash + 1) };
}
