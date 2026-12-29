import type { CanvasController } from '../canvas/controller';
import { type MenuEntry, MOD } from '../shell/Menu';
import type { Store } from '../store';
import { pathOf } from '../views';
import {
  alignElements,
  duplicateElements,
  orderElements,
  releaseElements,
  removeElements,
  selectAll,
} from './arrange';
import { iconOf, insertList, insertText, pickImages } from './insert';
import { setOneByOne, setSteps, isOneByOne } from './deck';
import { openEditor } from './text';

/** What the right mouse button offers on the canvas. */
export function contextMenu(store: Store, canvas: CanvasController): (MenuEntry | null)[] {
  const { selection, step } = store.state;
  const off = !store.editable;
  const elements = store.selected;
  const single = elements.length === 1 ? elements[0] : undefined;
  if (selection.length === 0)
    return [
      { label: 'Insert text', disabled: off, run: () => insertText(store) },
      { label: 'Insert list', disabled: off, run: () => insertList(store) },
      {
        label: 'Insert component',
        disabled: off,
        run: () => store.setDialog({ kind: 'components' }),
      },
      { label: 'Insert picture', disabled: off, run: () => void pickImages(store) },
      { label: 'Insert icon', disabled: off, run: () => store.setDialog({ kind: 'icons' }) },
      null,
      { label: 'Select all', shortcut: `${MOD} A`, run: () => selectAll(store) },
      { label: 'Show in source', run: () => store.openSource(store.slide?.range) },
    ];
  const names: Partial<Record<string, string>> = {
    tikz: 'Open in the diagram editor',
    math: 'Edit formula',
    code: 'Edit code',
    raw: 'Edit LaTeX',
    toc: 'Edit LaTeX',
  };
  const title = /^(sub)?title$/.test(pathOf(selection[0]!));
  const edit: MenuEntry[] =
    selection.length === 1 && single?.kind !== 'image'
      ? [
          {
            label: names[single?.kind ?? ''] ?? 'Edit text',
            shortcut: 'Enter',
            disabled: off,
            run: () => openEditor(store, canvas, selection[0]!),
          },
        ]
      : [];
  const icon: MenuEntry[] =
    single && (single.image || iconOf(store, single))
      ? [
          {
            label: single.image ? 'Replace with an icon' : 'Choose another icon',
            disabled: off,
            run: () => store.setDialog({ kind: 'icons', replace: single.id }),
          },
        ]
      : [];
  const remove: MenuEntry = {
    label: 'Delete',
    shortcut: 'Del',
    disabled: off,
    run: () => void removeElements(store),
  };
  const source: MenuEntry = { label: 'Show in source', run: () => store.openSource() };
  if (title) return [...edit, remove, null, source];
  const ids = elements.map((element) => element.id);
  return [
    ...edit,
    ...icon,
    {
      label: 'Duplicate',
      shortcut: `${MOD} D`,
      disabled: off,
      run: () => duplicateElements(store),
    },
    remove,
    null,
    {
      label: 'Bring to front',
      shortcut: `${MOD} Shift ]`,
      disabled: off,
      run: () => orderElements(store, 'front'),
    },
    {
      label: 'Send to back',
      shortcut: `${MOD} Shift [`,
      disabled: off,
      run: () => orderElements(store, 'back'),
    },
    {
      label: elements.length > 1 ? 'Align centers' : 'Center on the slide',
      disabled: off,
      run: () => alignElements(store, canvas, 'center'),
    },
    ...(elements.some((element) => element.placement)
      ? [{ label: 'Let TeX arrange it', disabled: off, run: () => releaseElements(store) }]
      : []),
    null,
    ...(single?.items
      ? [
          {
            label: 'Show items one by one',
            disabled: off,
            checked: isOneByOne(store.source, single),
            run: () => setOneByOne(store, single.id, !isOneByOne(store.source, single)),
          },
        ]
      : []),
    {
      label: 'Appear on the next step',
      disabled: off,
      run: () => setSteps(store, ids, [{ from: Math.max(step, store.slide?.stepCount ?? 1) + 1 }]),
    },
    null,
    source,
  ];
}
