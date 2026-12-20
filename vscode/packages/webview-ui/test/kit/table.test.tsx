import { useState } from 'preact/hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'preact/test-utils';
import { Table, type Column } from '../../src/kit/components/Table';
import type { SortState } from '../../src/kit/sort';
import { click, fakeLayout, mount, press, type Mounted } from '../helpers';

interface Run {
  id: string;
  producer: string;
  seconds: number | null;
}

const columns: Column<Run>[] = [
  { id: 'producer', header: 'Producer', render: (r) => r.producer, sortValue: (r) => r.producer },
  {
    id: 'seconds',
    header: 'Duration',
    render: (r) => (r.seconds === null ? '' : `${r.seconds} s`),
    sortValue: (r) => r.seconds,
    align: 'end',
  },
];

function runs(n: number): Run[] {
  return Array.from({ length: n }, (_, i) => ({ id: `run-${i}`, producer: `p${i}`, seconds: i }));
}

function Harness(props: {
  rows: Run[];
  multiple?: boolean;
  onActivate?: (r: Run) => void;
  onSelection?: (keys: readonly string[]) => void;
  initialSelection?: string[];
}) {
  const [selection, setSelection] = useState<readonly string[]>(props.initialSelection ?? []);
  const [sort, setSort] = useState<SortState | undefined>();
  return (
    <Table
      label="Runs"
      columns={columns}
      rows={props.rows}
      rowKey={(r) => r.id}
      selection={selection}
      onSelectionChange={(keys) => {
        setSelection(keys);
        props.onSelection?.(keys);
      }}
      multiple={props.multiple}
      onActivate={props.onActivate}
      sort={sort}
      onSortChange={setSort}
      rowContext={(r, selected) => ({ runId: r.id, selectedCount: selected.length })}
      empty={<span>No runs yet</span>}
    />
  );
}

let view: Mounted | undefined;
let restoreLayout: (() => void) | undefined;

beforeEach(() => {
  document.body.replaceChildren();
  restoreLayout = fakeLayout(22 + 24 * 10);
});
afterEach(() => {
  view?.unmount();
  view = undefined;
  restoreLayout?.();
});

const rowEls = () => [...document.querySelectorAll<HTMLElement>('[role="row"].acadus-grid__row')];
const grid = () => document.querySelector<HTMLElement>('[role="grid"]') as HTMLElement;

describe('Table', () => {
  it('renders only the rows in view for a long list', async () => {
    view = await mount(<Harness rows={runs(5000)} />);
    expect(rowEls().length).toBeLessThan(40);
    expect(rowEls().length).toBeGreaterThan(8);
    expect(grid().getAttribute('aria-rowcount')).toBe('5001');
    expect(rowEls()[0]?.getAttribute('aria-rowindex')).toBe('2');
  });

  it('has grid semantics: named table, headings, cells, one tab stop', async () => {
    view = await mount(<Harness rows={runs(3)} />);
    expect(grid().getAttribute('aria-label')).toBe('Runs');
    expect(grid().tabIndex).toBe(0);
    expect(
      [...document.querySelectorAll('[role="columnheader"]')].map((e) => e.textContent),
    ).toEqual(['Producer', 'Duration']);
    expect(document.querySelectorAll('[role="gridcell"]')).toHaveLength(6);
    // Sortable headings are buttons in the normal tab order.
    expect(document.querySelectorAll('[role="columnheader"] button:not([disabled])')).toHaveLength(
      2,
    );
  });

  it('shows the empty content when there are no rows', async () => {
    view = await mount(<Harness rows={[]} />);
    expect(document.body.textContent).toContain('No runs yet');
    expect(rowEls()).toHaveLength(0);
  });

  it('selects on click and reports the selection', async () => {
    const onSelection = vi.fn();
    view = await mount(<Harness rows={runs(5)} onSelection={onSelection} />);
    await click(rowEls()[2] as HTMLElement);
    expect(onSelection).toHaveBeenLastCalledWith(['run-2']);
    expect(rowEls()[2]?.getAttribute('aria-selected')).toBe('true');
    expect(grid().getAttribute('aria-activedescendant')).toBe(rowEls()[2]?.id);
  });

  it('moves the active row with the arrow keys and selects it', async () => {
    const onSelection = vi.fn();
    view = await mount(
      <Harness rows={runs(5)} onSelection={onSelection} initialSelection={['run-1']} />,
    );
    await press(grid(), 'ArrowDown');
    await press(grid(), 'ArrowDown');
    expect(onSelection).toHaveBeenLastCalledWith(['run-3']);
    await press(grid(), 'Home');
    expect(onSelection).toHaveBeenLastCalledWith(['run-0']);
    await press(grid(), 'End');
    expect(onSelection).toHaveBeenLastCalledWith(['run-4']);
    await press(grid(), 'ArrowUp');
    expect(onSelection).toHaveBeenLastCalledWith(['run-3']);
  });

  it('extends and toggles the selection in multiple mode, and selects all', async () => {
    const onSelection = vi.fn();
    view = await mount(<Harness rows={runs(6)} multiple onSelection={onSelection} />);
    await click(rowEls()[1] as HTMLElement);
    await press(grid(), 'ArrowDown', { shiftKey: true });
    await press(grid(), 'ArrowDown', { shiftKey: true });
    expect(onSelection).toHaveBeenLastCalledWith(['run-1', 'run-2', 'run-3']);
    await press(grid(), 'a', { ctrlKey: true });
    expect(onSelection).toHaveBeenLastCalledWith(runs(6).map((r) => r.id));
    expect(grid().getAttribute('aria-multiselectable')).toBe('true');
  });

  it('does not select several rows in single mode', async () => {
    const onSelection = vi.fn();
    view = await mount(<Harness rows={runs(6)} onSelection={onSelection} />);
    await click(rowEls()[1] as HTMLElement);
    await click(rowEls()[3] as HTMLElement, { shiftKey: true });
    expect(onSelection).toHaveBeenLastCalledWith(['run-3']);
    await press(grid(), 'a', { ctrlKey: true });
    expect(onSelection).toHaveBeenLastCalledWith(['run-3']);
  });

  it('activates the active row with Enter and a row with a double click', async () => {
    const onActivate = vi.fn();
    view = await mount(
      <Harness rows={runs(5)} onActivate={onActivate} initialSelection={['run-2']} />,
    );
    await press(grid(), 'Enter');
    expect(onActivate).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'run-2' }));
    await act(() => {
      rowEls()[4]?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(onActivate).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'run-4' }));
  });

  it('sorts from the headings and says so with aria-sort', async () => {
    view = await mount(<Harness rows={runs(4)} />);
    const heading = (name: string) =>
      [...document.querySelectorAll<HTMLElement>('[role="columnheader"]')].find(
        (h) => h.textContent === name,
      ) as HTMLElement;
    expect(heading('Duration').getAttribute('aria-sort')).toBe('none');
    await click(heading('Duration').querySelector('button') as HTMLElement);
    await click(heading('Duration').querySelector('button') as HTMLElement);
    expect(heading('Duration').getAttribute('aria-sort')).toBe('descending');
    expect(rowEls().map((r) => r.querySelector('[role="gridcell"]')?.textContent)).toEqual([
      'p3',
      'p2',
      'p1',
      'p0',
    ]);
    await click(heading('Duration').querySelector('button') as HTMLElement);
    expect(rowEls().map((r) => r.querySelector('[role="gridcell"]')?.textContent)).toEqual([
      'p0',
      'p1',
      'p2',
      'p3',
    ]);
  });

  it('gives each row the data for the editor context menu, including how many are selected', async () => {
    view = await mount(<Harness rows={runs(4)} multiple initialSelection={['run-0', 'run-1']} />);
    expect(JSON.parse(rowEls()[1]?.getAttribute('data-vscode-context') ?? '{}')).toEqual({
      preventDefaultContextMenuItems: true,
      runId: 'run-1',
      selectedCount: 2,
    });
  });

  it('opens the context menu of the active row from the keyboard', async () => {
    view = await mount(<Harness rows={runs(4)} initialSelection={['run-2']} />);
    const seen: string[] = [];
    document.addEventListener(
      'contextmenu',
      (event) => seen.push((event.target as HTMLElement).id),
      { once: true },
    );
    await press(grid(), 'ContextMenu');
    expect(seen).toEqual([rowEls()[2]?.id]);
  });

  it('keeps the selection when a context menu opens on a selected row', async () => {
    const onSelection = vi.fn();
    view = await mount(
      <Harness
        rows={runs(5)}
        multiple
        onSelection={onSelection}
        initialSelection={['run-1', 'run-2']}
      />,
    );
    await act(() => {
      rowEls()[2]?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 2 }));
    });
    expect(onSelection).not.toHaveBeenCalled();
    expect(rowEls()[1]?.getAttribute('aria-selected')).toBe('true');
  });

  it('gives cells a tooltip with their full text when asked, and not otherwise', async () => {
    function Titled(props: { titles: boolean }) {
      return (
        <Table
          label="Runs"
          columns={columns}
          rows={runs(2)}
          rowKey={(r) => r.id}
          selection={[]}
          onSelectionChange={() => undefined}
          cellTitles={props.titles}
        />
      );
    }
    view = await mount(<Titled titles />);
    expect(
      [...document.querySelectorAll('[role="gridcell"]')].map((c) => c.getAttribute('title')),
    ).toEqual(['p0', '0 s', 'p1', '1 s']);
    view.unmount();
    view = await mount(<Titled titles={false} />);
    expect(document.querySelector('[role="gridcell"]')?.hasAttribute('title')).toBe(false);
  });

  it('starts a text column at the width of its longest text, the same in every row, and not below its minimum', async () => {
    const wide: Column<Run>[] = [
      { id: 'a', header: 'A', minWidth: 40, render: (r) => r.producer },
      {
        id: 'b',
        header: 'B',
        minWidth: 40,
        render: (r) => (r.seconds === 0 ? '0.9333 ± 0.0136 and more' : 'x'),
      },
      { id: 'c', header: 'C', minWidth: 120, render: (r) => <span>{r.id}</span> },
    ];
    view = await mount(
      <Table
        label="W"
        columns={wide}
        rows={runs(2)}
        rowKey={(r) => r.id}
        selection={[]}
        onSelectionChange={() => undefined}
      />,
    );
    const basis = (cell: Element) => (cell as HTMLElement).style.flexBasis;
    const cells = [...document.querySelectorAll('[role="gridcell"]')];
    expect(basis(cells[0] as Element)).toBe('40px');
    expect(basis(cells[1] as Element)).toBe(`${24 * 7 + 14}px`);
    expect(basis(cells[4] as Element)).toBe(basis(cells[1] as Element));
    // Markup cells start at their minimum.
    expect(basis(cells[2] as Element)).toBe('120px');
  });

  it('drops a selected row that disappears from the data', async () => {
    const onSelection = vi.fn();
    view = await mount(
      <Harness rows={runs(4)} onSelection={onSelection} initialSelection={['run-3']} />,
    );
    await view.rerender(
      <Harness rows={runs(3)} onSelection={onSelection} initialSelection={['run-3']} />,
    );
    expect(rowEls().every((r) => r.getAttribute('aria-selected') === 'false')).toBe(true);
  });
});
