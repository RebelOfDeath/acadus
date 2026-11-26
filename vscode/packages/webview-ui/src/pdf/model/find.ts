/** Find in the PDF: matching over the text items of a page, pure so it can be tested without pdf.js. */

export interface PageMatch {
  page: number;
  /** Index of the first and the last text item the match touches. */
  itemStart: number;
  itemEnd: number;
  /** Offsets of the match in the page's joined text. */
  start: number;
  end: number;
}

/** pdf.js splits a line into items; consecutive items on one line need no space, so the join adds none. */
export function joinItems(items: readonly string[]): { text: string; starts: number[] } {
  const starts: number[] = [];
  let text = '';
  for (const it of items) {
    starts.push(text.length);
    text += it;
  }
  return { text, starts };
}

function indexOfItem(starts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((starts[mid] ?? 0) <= offset) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

/** All matches of `query` on one page. Whitespace runs in the page text and the query compare equal to a single space. */
export function findInPage(
  page: number,
  items: readonly string[],
  query: string,
  matchCase: boolean,
): PageMatch[] {
  const q = normalise(query, matchCase);
  if (q.length === 0) return [];
  const { text, starts } = joinItems(items);
  // Collapse whitespace while keeping a map from the collapsed offsets back to the joined text.
  const map: number[] = [];
  let flat = '';
  let prevSpace = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    const isSpace = /\s/.test(ch);
    if (isSpace && prevSpace) continue;
    flat += isSpace ? ' ' : matchCase ? ch : ch.toLowerCase();
    map.push(i);
    prevSpace = isSpace;
  }
  const out: PageMatch[] = [];
  let from = 0;
  for (;;) {
    const at = flat.indexOf(q, from);
    if (at < 0) break;
    const start = map[at] ?? 0;
    const endFlat = at + q.length - 1;
    const end = (map[endFlat] ?? start) + 1;
    out.push({
      page,
      itemStart: indexOfItem(starts, start),
      itemEnd: indexOfItem(starts, end - 1),
      start,
      end,
    });
    from = at + Math.max(1, q.length);
  }
  return out;
}

function normalise(q: string, matchCase: boolean): string {
  const t = q.trim().replace(/\s+/g, ' ');
  return matchCase ? t : t.toLowerCase();
}

/** The index of the next match after `current` (wrapping), or the first when there is no current one. */
export function stepMatch(
  count: number,
  current: number | undefined,
  direction: 1 | -1,
): number | undefined {
  if (count === 0) return undefined;
  if (current === undefined) return direction > 0 ? 0 : count - 1;
  return (current + direction + count) % count;
}
