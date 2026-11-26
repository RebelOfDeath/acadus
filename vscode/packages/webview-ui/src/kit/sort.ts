export type SortDirection = 'ascending' | 'descending';

export interface SortState {
  readonly column: string;
  readonly direction: SortDirection;
}

export type SortValue = string | number | null | undefined;

/** The next state when the heading of `column` is activated: ascending, then descending, then unsorted. */
export function nextSort(current: SortState | undefined, column: string): SortState | undefined {
  if (current?.column !== column) return { column, direction: 'ascending' };
  if (current.direction === 'ascending') return { column, direction: 'descending' };
  return undefined;
}

/**
 * Compare two cell values. Numbers compare as numbers, text compares by locale with digits in order
 * (`run 2` before `run 10`), and a blank value sorts last in both directions.
 */
export function compareValues(a: SortValue, b: SortValue, direction: SortDirection): number {
  const blankA = a === null || a === undefined || a === '';
  const blankB = b === null || b === undefined || b === '';
  if (blankA || blankB) return blankA === blankB ? 0 : blankA ? 1 : -1;
  const raw =
    typeof a === 'number' && typeof b === 'number'
      ? a - b
      : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
  return direction === 'ascending' ? raw : -raw;
}

/** A stable sorted copy. `valueOf` reads the sort value of a row. */
export function sortRows<Row>(
  rows: readonly Row[],
  sort: SortState | undefined,
  valueOf: ((row: Row, column: string) => SortValue) | undefined,
): Row[] {
  if (!sort || !valueOf) return [...rows];
  return rows
    .map((row, index) => ({ row, index }))
    .sort((x, y) => {
      const result = compareValues(
        valueOf(x.row, sort.column),
        valueOf(y.row, sort.column),
        sort.direction,
      );
      return result !== 0 ? result : x.index - y.index;
    })
    .map((entry) => entry.row);
}
