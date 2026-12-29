/**
 * Finds, for each entry of `after`, the entry of `before` it was: the common start and end first, then equal text in
 * between, then what is left in order. Used for slides and for elements, whose ids are only positions.
 */
export function match(before: readonly string[], after: readonly string[]): (number | undefined)[] {
  const result = new Array<number | undefined>(after.length).fill(undefined);
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) {
    result[start] = start;
    start++;
  }
  let end = 0;
  while (
    end < before.length - start &&
    end < after.length - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  ) {
    result[after.length - 1 - end] = before.length - 1 - end;
    end++;
  }
  const free = new Map<string, number[]>();
  for (let i = start; i < before.length - end; i++) {
    const list = free.get(before[i]!);
    if (list) list.push(i);
    else free.set(before[i]!, [i]);
  }
  const taken = new Set<number>();
  for (let i = start; i < after.length - end; i++) {
    const list = free.get(after[i]!);
    const found = list?.shift();
    if (found === undefined) continue;
    result[i] = found;
    taken.add(found);
  }
  // Changed entries keep their place between their neighbours when as many were there before.
  let i = start;
  while (i < after.length - end) {
    if (result[i] !== undefined) {
      i++;
      continue;
    }
    let stop = i;
    while (stop < after.length - end && result[stop] === undefined) stop++;
    const left = i > 0 ? result[i - 1] : -1;
    const next = stop < after.length ? result[stop] : before.length;
    if (left !== undefined && next !== undefined && next > left) {
      const gap: number[] = [];
      for (let j = left + 1; j < next; j++) if (!taken.has(j)) gap.push(j);
      if (gap.length === stop - i) gap.forEach((j, k) => (result[i + k] = j));
    }
    i = stop;
  }
  return result;
}
