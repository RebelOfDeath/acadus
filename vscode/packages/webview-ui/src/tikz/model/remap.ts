import type { SceneIndex, Item } from './scene';

/**
 * Finds the items of one picture in a later one. Source ids are positions, so they shift whenever statements come or
 * go. An item is matched by its node name, else by its unchanged source text, else by where its statement starts
 * once the edit is taken into account.
 */
export function remapIds(before: SceneIndex, after: SceneIndex, ids: readonly string[]): string[] {
  const out: string[] = [];
  for (const id of ids) {
    const found = remapId(before, after, id);
    if (found && !out.includes(found)) out.push(found);
  }
  return out;
}

export function remapId(before: SceneIndex, after: SceneIndex, id: string): string | undefined {
  const item = before.items.get(id);
  if (!item) return undefined;
  const candidates = [...after.items.values()].filter((c) => c.kind === item.kind);
  if (item.name) {
    const named = candidates.filter((c) => c.name === item.name);
    if (named.length === 1) return named[0]!.id;
  }
  const textOf = (index: SceneIndex, i: Item) => index.snapshot.source.slice(i.from, i.to);
  const text = textOf(before, item);
  const same = candidates.filter((c) => textOf(after, c) === text);
  if (same.length === 1) return same[0]!.id;

  const from = shiftOffset(before.snapshot.source, after.snapshot.source, item.from);
  const placed = (same.length > 0 ? same : candidates).find((c) => c.from === from);
  if (placed) return placed.id;
  if (same.length > 1) {
    const rank = [...before.items.values()].filter(
      (i) => i.kind === item.kind && textOf(before, i) === text && i.from < item.from,
    ).length;
    return same[Math.min(rank, same.length - 1)]!.id;
  }
  return undefined;
}

/** Where an offset of `before` is in `after`, taking the two as differing in one stretch. */
export function shiftOffset(before: string, after: string, offset: number): number {
  const max = Math.min(before.length, after.length);
  let start = 0;
  while (start < max && before[start] === after[start]) start++;
  let end = 0;
  while (end < max - start && before[before.length - 1 - end] === after[after.length - 1 - end])
    end++;
  if (offset < start) return offset;
  // What stands in the unchanged tail moved with it, also when the insertion is exactly in front of it.
  if (offset >= before.length - end) return offset + after.length - before.length;
  return start;
}

interface Pictures {
  source: string;
  figures: readonly { range: { from: number; to: number } }[];
}

/**
 * Which picture of `after` is picture `index` of `before`: the one with the same text, or, when the picture
 * itself was edited, the one that starts where it started. Undefined when that is not certain.
 * `changed` is the part of `before.source` that was replaced, by `length` characters.
 */
export function samePicture(
  before: Pictures,
  index: number,
  after: Pictures,
  changed: { from: number; to: number },
  length: number,
): number | undefined {
  const figure = before.figures[index];
  if (!figure) return undefined;
  const textOf = (of: Pictures, at: number): string => {
    const range = of.figures[at]!.range;
    return of.source.slice(range.from, range.to);
  };
  const text = textOf(before, index);
  const equal = (of: Pictures): number[] =>
    of.figures.map((_, i) => i).filter((i) => textOf(of, i) === text);
  const then = equal(before);
  const now = equal(after);
  if (now.length > 0) return now.length === then.length ? now[then.indexOf(index)] : undefined;
  if (after.figures.length !== before.figures.length) return undefined;
  const start = figure.range.from;
  let moved: number;
  if (start < changed.from) moved = start;
  else if (start >= changed.to) moved = start + length - (changed.to - changed.from);
  else return undefined;
  const found = after.figures.findIndex((f) => f.range.from === moved);
  return found === index ? found : undefined;
}
