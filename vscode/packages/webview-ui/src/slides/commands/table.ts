/** Rows and columns of a table. */
import { parseTable, SlideEditRefused, type SlideOperation } from '../engine';
import type { Store } from '../store';
import { elementOf } from '../text/target';
import { perform } from './perform';
import { editedCell, editWhenDrawn } from './text';

export type TableChange = 'add-row' | 'add-column' | 'remove-row' | 'remove-column';

const LABELS: Record<TableChange, string> = {
  'add-row': 'Add row',
  'add-column': 'Add column',
  'remove-row': 'Remove row',
  'remove-column': 'Remove column',
};

/** Changes the table at the cell that was edited last, or at its end. */
export function changeTable(store: Store, id: string, change: TableChange): void {
  store.flush();
  const known = editedCell.get(store);
  const part = known?.id === id ? known.part : undefined;
  let place = { row: 0, column: 0 };
  void perform(store, LABELS[change], (context): SlideOperation[] => {
    const element = context.id(id);
    const { deck, source } = context.text;
    const now = elementOf(deck.slides[Number(element.split('/')[0])], element);
    const table = now && parseTable(source, now.innerRange);
    if (!table) throw new SlideEditRefused('This table cannot be read. Change its source.');
    const cells = table.rows.flatMap((row, i) =>
      row.cells.map(({ column }) => ({ row: i, column })),
    );
    const { row, column } = cells[part ?? cells.length - 1] ?? cells.at(-1) ?? place;
    switch (change) {
      case 'add-row':
        place = { row: row + 1, column: 0 };
        return [{ op: 'insertRow', element, row: row + 1 }];
      case 'add-column':
        place = { row, column: column + 1 };
        return [{ op: 'insertColumn', element, column: column + 1 }];
      case 'remove-row':
        place = { row: Math.max(0, row - 1), column };
        return [{ op: 'deleteRow', element, row }];
      case 'remove-column':
        place = { row, column: Math.max(0, column - 1) };
        return [{ op: 'deleteColumn', element, column }];
    }
  }).then((done) => {
    const [now] = store.state.selection;
    const element = store.element(now);
    const table = element && parseTable(store.source, element.innerRange);
    if (!done || now === undefined || !table) return;
    const cells = table.rows.flatMap((row, i) => row.cells.map((cell) => ({ row: i, cell })));
    const index = cells.findIndex(
      ({ row, cell }) => row === place.row && cell.column === place.column,
    );
    if (index < 0) return;
    editedCell.set(store, { id: now, part: index });
    if (change.startsWith('add')) editWhenDrawn(store, { id: now, part: String(index) });
  });
}
