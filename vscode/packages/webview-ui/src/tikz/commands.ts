/** What the keyboard, the context menu and the header do with the selection. */
import type { EditAction } from '@acadus/tikz-engine';
import type { CanvasController } from './canvas/controller';
import { wp } from './canvas/tools';
import type { Store } from './store';

export type AlignMode = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';

/** Kept for hosts where the page may not read the system clipboard. */
let remembered = '';

export function selectionText(store: Store): string {
  const index = store.index;
  if (!index) return '';
  return store.state.selection
    .flatMap((id) => index.items.get(id) ?? [])
    .sort((a, b) => a.from - b.from)
    .map((item) => index.snapshot.source.slice(item.from, item.to))
    .join('\n');
}

export function copy(store: Store): string {
  const text = selectionText(store);
  if (text) remembered = text;
  return text;
}

export function remove(store: Store, canvas: CanvasController): void {
  const ids = [...store.state.selection];
  const handle = canvas.activeHandle;
  const edit = handle
    ? [...(store.index?.handles.get(ids[0] ?? '') ?? [])].find((h) => h.id === handle)
    : undefined;
  if (edit && ids.length === 1 && edit.kind === 'path-point') {
    void store.run(
      { kind: 'deletePathPoint', elementId: ids[0]!, handleId: edit.id },
      'Delete point',
    );
  } else if (ids.length > 0) void store.run({ kind: 'deleteElements', elementIds: ids }, 'Delete');
}

export function cut(store: Store, canvas: CanvasController): string {
  const text = copy(store);
  if (text) remove(store, canvas);
  return text;
}

export function duplicate(store: Store): void {
  const ids = [...store.state.selection];
  if (ids.length === 0) return;
  void store.run(
    { kind: 'duplicateElements', elementIds: ids, delta: wp(store, { x: 10, y: -10 }) },
    'Duplicate',
  );
}

/** Pastes TikZ statements, a little down and to the right of where they were. */
export async function pasteText(store: Store, text: string): Promise<void> {
  if (!/\\[a-zA-Z]/.test(text)) {
    store.notify('The clipboard holds no TikZ statements.');
    return;
  }
  const statements = text.replace(/\\(begin|end)\{tikzpicture\}(\[[^\]]*\])?/g, '').trim();
  const wrapped = `\\begin{tikzpicture}\n${statements}\n\\end{tikzpicture}\n`;
  const parsed = await store.renderScratch(wrapped);
  const snippets = [...parsed.items.values()]
    .filter((item) => !item.parent && item.kind !== 'attached' && item.from >= 0)
    .sort((a, b) => a.from - b.from)
    .map((item) => parsed.snapshot.source.slice(item.from, item.to));
  const broken = parsed.snapshot.diagnostics.some((d) => d.severity === 'error');
  if (snippets.length === 0 || broken) {
    store.notify('The clipboard holds no TikZ statements.');
    return;
  }
  await store.run(
    { kind: 'pasteStatements', snippets, delta: wp(store, { x: 10, y: -10 }) },
    'Paste',
  );
}

export async function pasteFromClipboard(store: Store): Promise<void> {
  let text = '';
  try {
    text = await navigator.clipboard.readText();
  } catch {
    // No permission to read it: paste what was copied here.
  }
  await pasteText(store, text || remembered);
}

export function selectAll(store: Store, canvas: CanvasController): void {
  const index = store.index;
  if (index) store.select(index.topLevel(canvas.entered));
}

export function group(store: Store): void {
  if (store.state.selection.length > 0)
    void store.run({ kind: 'groupElements', elementIds: [...store.state.selection] }, 'Group');
}

export function ungroup(store: Store): void {
  const scopes = store.state.selection.filter((id) => store.index?.items.get(id)?.kind === 'scope');
  if (scopes.length === 0) store.notify('Select a group to ungroup.');
  else void store.run({ kind: 'ungroupElements', elementIds: scopes }, 'Ungroup');
}

export function align(store: Store, mode: AlignMode): void {
  void store.run({ kind: 'alignElements', elementIds: [...store.state.selection], mode }, 'Align');
}

export function distribute(store: Store, axis: 'horizontal' | 'vertical'): void {
  void store.run(
    { kind: 'distributeElements', elementIds: [...store.state.selection], axis },
    'Distribute',
  );
}

type Direction = Extract<EditAction, { kind: 'reorderElements' }>['direction'];

export function reorder(store: Store, direction: Direction): void {
  if (store.state.selection.length > 0)
    void store.run(
      { kind: 'reorderElements', elementIds: [...store.state.selection], direction },
      'Reorder',
    );
}
