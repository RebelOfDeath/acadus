import type { ComponentChildren } from 'preact';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { cx } from '../classNames';
import {
  EMPTY_SELECTION,
  move,
  moveTo,
  reconcile,
  select,
  selectAll,
  type SelectionState,
} from '../selection';
import { nextSort, sortRows, type SortState, type SortValue } from '../sort';
import { scrollToReveal, visibleRange } from '../virtual';
import { Icon } from './Icon';

export interface Column<Row> {
  readonly id: string;
  readonly header: string;
  /** What the cell shows. */
  render: (row: Row) => ComponentChildren;
  /** The text of the cell tooltip and the width estimate, for a cell that renders markup. */
  title?: (row: Row) => string | undefined;
  /** The value to sort by. A column without it cannot be sorted. */
  sortValue?: (row: Row) => SortValue;
  /** Share of the free width (default 1). */
  readonly flex?: number;
  /** The narrowest the column gets, in pixels (default 56). */
  readonly minWidth?: number;
  readonly align?: 'end';
  /**
   * The column shows only when the table is at least this wide, in pixels. A narrow sidebar then keeps the
   * columns that matter and leaves the rest to the row tooltip.
   */
  readonly minTableWidth?: number;
}

export interface TableProps<Row> {
  /** Names the table for screen readers. */
  label: string;
  columns: readonly Column<Row>[];
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  /** Selected row keys. The table is controlled so the view can enable its buttons from the selection. */
  selection: readonly string[];
  onSelectionChange: (keys: readonly string[]) => void;
  /** Allow several rows to be selected (Shift and Ctrl or Cmd click, Shift and arrows). */
  multiple?: boolean;
  /** Double-click, or Enter on the active row. */
  onActivate?: (row: Row) => void;
  /**
   * Data for the editor's context menu (`webview/context` menus). It becomes the row's `data-vscode-context`,
   * so a menu entry can use its keys in `when` clauses. `selected` holds the rows selected at that moment.
   */
  rowContext?: (row: Row, selected: readonly Row[]) => Record<string, unknown> | undefined;
  /** The text of the row tooltip. */
  rowTitle?: (row: Row) => string | undefined;
  /** Accessible name of a row, for screen readers (default: the text of its first cell). */
  rowLabel?: (row: Row) => string;
  sort?: SortState | undefined;
  onSortChange?: (sort: SortState | undefined) => void;
  /** Shown instead of the rows when there are none. */
  empty?: ComponentChildren;
  rowHeight?: number;
  /** Give each cell a tooltip with its full text, for tables whose cells can be cut (a row tooltip does not show then). */
  cellTitles?: boolean;
  /** Leave out the heading row, for a list of one column. */
  hideHeader?: boolean;
  /** Class for a row, for example to dim finished runs. */
  rowClass?: (row: Row) => string | undefined;
}

const HEADER_HEIGHT = 22;

/**
 * A table that renders only the rows in view, so a thousand run records cost no more than twenty. Columns can
 * be sorted from their headings, and the table is operated from the keyboard: Up, Down, Home, End, Page Up and
 * Page Down move the active row, Space and Shift or Ctrl with arrows select several, Enter activates, and the
 * context-menu key opens the editor's menu for the row. Focus stays on the table and `aria-activedescendant`
 * names the active row, the pattern of the WAI-ARIA grid.
 */
export function Table<Row>(props: TableProps<Row>) {
  const { rowKey, multiple = false, rowHeight = 24 } = props;
  const headerHeight = props.hideHeader ? 0 : HEADER_HEIGHT;
  const id = useId();
  const viewport = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState({ top: 0, height: 0, width: 0 });
  // Before the first measurement (and in a test DOM) the width is 0 and every column shows.
  const columns = props.columns.filter(
    (column) => !column.minTableWidth || scroll.width === 0 || scroll.width >= column.minTableWidth,
  );

  const rows = useMemo(() => {
    const valueOf = (row: Row, column: string) =>
      props.columns.find((c) => c.id === column)?.sortValue?.(row);
    return sortRows(props.rows, props.sort, valueOf);
  }, [props.rows, props.sort, props.columns]);
  const keys = useMemo(() => rows.map(rowKey), [rows, rowKey]);
  const byKey = useMemo(() => new Map(rows.map((row) => [rowKey(row), row])), [rows, rowKey]);

  const [state, setState] = useState<SelectionState>({
    selected: props.selection,
    active: props.selection[0],
    anchor: props.selection[0],
  });
  // The parent owns the selection: follow it when it changes from outside, and drop rows that went away.
  useEffect(() => {
    setState((current) => {
      const same =
        current.selected.length === props.selection.length &&
        current.selected.every((key, index) => key === props.selection[index]);
      return reconcile(same ? current : { ...current, selected: props.selection }, keys);
    });
  }, [props.selection, keys]);

  const apply = (next: SelectionState) => {
    setState(next);
    const changed =
      next.selected.length !== state.selected.length ||
      next.selected.some((key, i) => key !== state.selected[i]);
    if (changed) props.onSelectionChange(next.selected);
  };

  const totalWidth = columns.reduce((sum, column) => sum + (column.minWidth ?? 56), 0);

  // Track the viewport size and scroll position.
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = () =>
      setScroll({
        top: element.scrollTop,
        height: element.clientHeight,
        width: element.clientWidth,
      });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const range = visibleRange({
    count: rows.length,
    rowHeight,
    scrollTop: scroll.top,
    viewportHeight: Math.max(0, scroll.height - headerHeight),
  });

  // Keep the active row in view.
  const activeIndex = state.active === undefined ? -1 : keys.indexOf(state.active);
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element || activeIndex < 0 || element.clientHeight === 0) return;
    const top = scrollToReveal({
      index: activeIndex,
      rowHeight,
      scrollTop: element.scrollTop,
      viewportHeight: element.clientHeight,
      stickyTop: headerHeight,
    });
    if (top !== undefined) element.scrollTop = top;
  }, [activeIndex, rowHeight]);

  const selectedSet = new Set(state.selected);
  const selectedRows = () =>
    state.selected.flatMap((key) => (byKey.has(key) ? [byKey.get(key) as Row] : []));
  const rowId = (key: string) => `${id}-r-${keys.indexOf(key)}`;

  const onKeyDown = (event: KeyboardEvent) => {
    if (
      event.target !== event.currentTarget &&
      (event.target as HTMLElement).closest('button, a, input')
    )
      return;
    const modifiers = { shift: event.shiftKey, toggle: event.ctrlKey || event.metaKey };
    const page = Math.max(1, Math.floor(Math.max(0, scroll.height - headerHeight) / rowHeight) - 1);
    let next: SelectionState | undefined;
    switch (event.key) {
      case 'ArrowDown':
        next = move(state, keys, 1, modifiers, multiple);
        break;
      case 'ArrowUp':
        next = move(state, keys, -1, modifiers, multiple);
        break;
      case 'PageDown':
        next = move(state, keys, page, modifiers, multiple);
        break;
      case 'PageUp':
        next = move(state, keys, -page, modifiers, multiple);
        break;
      case 'Home':
        next = moveTo(state, keys, 'first', modifiers, multiple);
        break;
      case 'End':
        next = moveTo(state, keys, 'last', modifiers, multiple);
        break;
      case 'a':
      case 'A':
        if (!modifiers.toggle || !multiple) return;
        next = selectAll(keys, multiple, state);
        break;
      case ' ':
        if (state.active === undefined) return;
        next = select(state, keys, state.active, { toggle: true }, multiple);
        break;
      case 'Enter': {
        const row = state.active === undefined ? undefined : byKey.get(state.active);
        if (row) {
          event.preventDefault();
          props.onActivate?.(row);
        }
        return;
      }
      case 'ContextMenu':
      case 'F10': {
        if (event.key === 'F10' && !event.shiftKey) return;
        const element =
          state.active === undefined ? null : document.getElementById(rowId(state.active));
        if (element) {
          event.preventDefault();
          const box = element.getBoundingClientRect();
          element.dispatchEvent(
            new MouseEvent('contextmenu', {
              bubbles: true,
              cancelable: true,
              clientX: box.left + Math.min(24, box.width / 2),
              clientY: box.bottom,
            }),
          );
        }
        return;
      }
      default:
        return;
    }
    event.preventDefault();
    apply(next);
  };

  const onRowMouseDown = (event: MouseEvent, key: string) => {
    if (event.button === 2 && selectedSet.has(key)) {
      // Opening the menu on a selected row keeps the selection, as in a native list.
      setState({ ...state, active: key });
      return;
    }
    if (event.button !== 0 && event.button !== 2) return;
    apply(
      select(
        state,
        keys,
        key,
        { shift: event.shiftKey, toggle: event.ctrlKey || event.metaKey },
        multiple,
      ),
    );
    grid.current?.focus({ preventScroll: true });
    // Shift-click would start a text selection.
    if (event.shiftKey) event.preventDefault();
  };

  const activeId =
    state.active === undefined || activeIndex < 0 ? undefined : `${id}-r-${activeIndex}`;
  // A column that shows plain text starts at the width of its longest text (so a value is not cut while there is
  // room) and shrinks to its minimum when the table is narrow. Every row uses the same basis, so columns line up.
  const bases = useMemo(() => {
    const result = new Map<string, number>();
    for (const column of columns) {
      const minimum = column.minWidth ?? 56;
      let longest = column.header.length;
      let plain = true;
      for (const row of rows.slice(0, 200)) {
        const text = cellText(column, row);
        if (text === undefined) {
          plain = false;
          break;
        }
        longest = Math.max(longest, text.length);
      }
      result.set(
        column.id,
        plain ? Math.min(MAX_BASIS, Math.max(minimum, longest * CHAR_WIDTH + 14)) : minimum,
      );
    }
    return result;
  }, [columns, rows]);
  const widthFor = (column: Column<Row>) => ({
    flex: `${column.flex ?? 1} 1 ${bases.get(column.id) ?? column.minWidth ?? 56}px`,
    minWidth: `${column.minWidth ?? 56}px`,
  });

  const slice = rows.slice(range.start, range.end);
  const rowsLabel = (row: Row) =>
    props.rowLabel?.(row) ?? (columns[0] ? textOf(columns[0].render(row)) : undefined);

  return (
    <div
      class="acadus-grid"
      ref={grid}
      role="grid"
      aria-label={props.label}
      aria-rowcount={rows.length + 1}
      aria-colcount={columns.length}
      aria-multiselectable={multiple ? 'true' : undefined}
      aria-activedescendant={activeId}
      tabIndex={0}
      onKeyDown={onKeyDown}
    >
      <div
        class="acadus-grid__viewport"
        ref={viewport}
        onScroll={(event) => {
          const element = event.currentTarget;
          setScroll({
            top: element.scrollTop,
            height: element.clientHeight,
            width: element.clientWidth,
          });
        }}
      >
        <div class="acadus-grid__content" style={{ minWidth: `${totalWidth}px` }}>
          <div
            class={cx('acadus-grid__header', props.hideHeader && 'acadus-grid__header--hidden')}
            role="row"
            aria-rowindex={1}
          >
            {columns.map((column, index) => {
              const sorted = props.sort?.column === column.id ? props.sort.direction : undefined;
              const sortable = column.sortValue !== undefined && props.onSortChange !== undefined;
              return (
                <div
                  key={column.id}
                  role="columnheader"
                  aria-colindex={index + 1}
                  aria-sort={sorted ?? (sortable ? 'none' : undefined)}
                  style={widthFor(column)}
                  class="acadus-grid__heading-cell"
                >
                  <button
                    type="button"
                    class={cx(
                      'acadus-grid__heading',
                      sortable && 'acadus-grid__heading--sortable',
                      column.align === 'end' && 'acadus-grid__heading--end',
                    )}
                    disabled={!sortable}
                    onClick={() => props.onSortChange?.(nextSort(props.sort, column.id))}
                    title={sortable ? `Sort by ${column.header}` : undefined}
                  >
                    <span class="acadus-grid__heading-text">{column.header}</span>
                    {sorted ? (
                      <Icon name={sorted === 'ascending' ? 'arrow-up' : 'arrow-down'} />
                    ) : null}
                  </button>
                </div>
              );
            })}
          </div>
          {rows.length === 0 ? (
            <div class="acadus-grid__empty" role="row">
              {props.empty}
            </div>
          ) : (
            <div role="rowgroup">
              <div style={{ height: `${range.start * rowHeight}px` }} aria-hidden="true" />
              {slice.map((row, offset) => {
                const index = range.start + offset;
                const key = keys[index] as string;
                const selected = selectedSet.has(key);
                const context = props.rowContext?.(row, selectedRows());
                return (
                  <div
                    key={key}
                    id={`${id}-r-${index}`}
                    role="row"
                    aria-rowindex={index + 2}
                    aria-selected={selected}
                    aria-label={rowsLabel(row)}
                    title={props.rowTitle?.(row)}
                    class={cx(
                      'acadus-grid__row',
                      state.active === key && 'acadus-grid__row--active',
                      props.rowClass?.(row),
                    )}
                    style={{ height: `${rowHeight}px` }}
                    data-vscode-context={contextAttribute(context)}
                    onMouseDown={(event) => onRowMouseDown(event, key)}
                    onDblClick={() => props.onActivate?.(row)}
                  >
                    {columns.map((column, columnIndex) => (
                      <div
                        key={column.id}
                        role="gridcell"
                        aria-colindex={columnIndex + 1}
                        class={cx(
                          'acadus-grid__cell',
                          column.align === 'end' && 'acadus-grid__cell--end',
                        )}
                        style={widthFor(column)}
                        title={props.cellTitles ? cellText(column, row) : undefined}
                      >
                        {column.render(row)}
                      </div>
                    ))}
                  </div>
                );
              })}
              <div
                style={{ height: `${Math.max(0, rows.length - range.end) * rowHeight}px` }}
                aria-hidden="true"
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** The `data-vscode-context` of a row: the data of the menu, with the editor's default web menu items turned off. */
export function contextAttribute(context: Record<string, unknown> | undefined): string | undefined {
  return context ? JSON.stringify({ preventDefaultContextMenuItems: true, ...context }) : undefined;
}

/** Pixels per character that the widths of text columns are estimated with, and the widest such column. */
const CHAR_WIDTH = 7;
const MAX_BASIS = 320;

/** The text of a cell: the column's `title`, else the plain text it renders, else `undefined` (a cell with markup). */
function cellText<Row>(column: Column<Row>, row: Row): string | undefined {
  const given = column.title?.(row);
  if (given !== undefined) return given;
  const rendered = column.render(row);
  if (rendered === null || rendered === undefined || rendered === false) return '';
  return textOf(rendered);
}

/** The text of a cell, for the accessible name of its row. Only plain strings and numbers give text. */
function textOf(node: ComponentChildren): string | undefined {
  return typeof node === 'string' || typeof node === 'number' ? String(node) : undefined;
}

export { EMPTY_SELECTION };
