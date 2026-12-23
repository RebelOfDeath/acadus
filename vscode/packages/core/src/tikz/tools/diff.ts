/** A run of lines that changed. `line` is where it starts in the old text, from 1. */
export interface Hunk {
  line: number;
  removed: string[];
  added: string[];
}

/** Larger changed regions are answered as one hunk, so the table below stays small. */
const MAX_CELLS = 250_000;

export function lineChanges(before: string, after: string): Hunk[] {
  const a = before.split('\n');
  const b = after.split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  ) {
    end++;
  }
  const old = a.slice(start, a.length - end);
  const next = b.slice(start, b.length - end);
  if (old.length === 0 && next.length === 0) return [];
  if (old.length * next.length > MAX_CELLS) return [{ line: start + 1, removed: old, added: next }];
  const table = Array.from({ length: old.length + 1 }, () =>
    new Array<number>(next.length + 1).fill(0),
  );
  for (let i = old.length - 1; i >= 0; i--) {
    for (let j = next.length - 1; j >= 0; j--) {
      table[i]![j] =
        old[i] === next[j]
          ? table[i + 1]![j + 1]! + 1
          : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
  }
  const hunks: Hunk[] = [];
  let open: Hunk | undefined;
  let i = 0;
  let j = 0;
  while (i < old.length || j < next.length) {
    if (i < old.length && j < next.length && old[i] === next[j]) {
      open = undefined;
      i++;
      j++;
      continue;
    }
    if (!open) {
      open = { line: start + i + 1, removed: [], added: [] };
      hunks.push(open);
    }
    if (j >= next.length || (i < old.length && table[i + 1]![j]! >= table[i]![j + 1]!)) {
      open.removed.push(old[i++]!);
    } else open.added.push(next[j++]!);
  }
  return hunks;
}
