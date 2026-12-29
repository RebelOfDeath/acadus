/** Text, the source, and what opens to edit an element. */
import type { CanvasController } from '../canvas/controller';
import type { SlideElement } from '../engine';
import { SlideEditRefused } from '../engine';
import type { EditingText, Store } from '../store';
import { everything, format, setList, type TextDoc } from '../text/doc';
import type { FormatName } from '../text/inline';
import { cellsOf, elementOf, isEmptyDoc, placeOf, type TextTarget } from '../text/target';
import { readDoc, smallest, writeDoc } from '../text/write';
import { type DeckText, pathOf } from '../views';
import { removeElements } from './arrange';
import { editOf } from './perform';

const slideIn = (text: DeckText, id: string) => text.deck.slides[Number(id.split('/')[0])];

function elementIn(text: DeckText, id: string): SlideElement {
  const element = elementOf(slideIn(text, id), id);
  if (!element) throw new SlideEditRefused('What you edited is no longer in the document.');
  return element;
}

/** Writes what a text field has. */
export function writeText(
  store: Store,
  id: string,
  target: TextTarget,
  doc: TextDoc,
  seen: DeckText,
): Promise<boolean> {
  // A text that nothing is left of is taken away, as in other programs.
  if (isEmptyDoc(doc) && !target.single && store.element(id)?.placement)
    return removeElements(store, [id]);
  return store.transact(
    'Edit text',
    (context) => {
      const now = context.id(id);
      return editOf(context.text, target.write(context.text, now, doc), [now]);
    },
    seen,
  );
}

function changeDoc(
  store: Store,
  id: string,
  label: string,
  change: (doc: TextDoc) => TextDoc,
): void {
  store.flush();
  void store.transact(label, (context) => {
    const now = context.id(id);
    const element = elementIn(context.text, now);
    const doc = change(readDoc(context.text.source, element));
    return editOf(context.text, writeDoc(context.text.source, element, doc), [now]);
  });
}

/** Formats all the text of an element. */
export const formatElement = (
  store: Store,
  id: string,
  name: FormatName,
  value: string | undefined,
) =>
  changeDoc(store, id, 'Change text style', (doc) => format(doc, everything(doc), name, value).doc);

export const listElement = (store: Store, id: string, kind: 'none' | 'bullets' | 'numbers') =>
  changeDoc(store, id, 'Change list', (doc) => setList(doc, everything(doc), kind).doc);

/** Writes the source panel. `shown` is `<element id>|<slide>` as the panel had it. */
export function replaceSource(store: Store, shown: string, value: string, seen?: DeckText): void {
  const [id, slide] = shown.split('|') as [string, string];
  void store.transact(
    'Edit source',
    (context) => {
      const { text } = context;
      const path = id ? pathOf(id) : '';
      const range =
        id && path !== 'title' && path !== 'subtitle'
          ? elementIn(text, context.id(id)).range
          : text.deck.slides[context.slide(Number(slide))]!.range;
      return editOf(text, smallest(text.source, range, value));
    },
    seen,
  );
}

/** Replaces an element and keeps the wrappers that place and animate it. */
export function replaceInner(store: Store, id: string, value: string, label: string): void {
  void store.transact(label, (context) => {
    const now = context.id(id);
    const { innerRange } = elementIn(context.text, now);
    return editOf(context.text, smallest(context.text.source, innerRange, value), [now]);
  });
}

/** Opens whatever edits an element: the text field, a dialog, or the diagram editor. */
export function openEditor(
  store: Store,
  canvas: CanvasController | undefined,
  id: string,
  at?: { x: number; y: number },
): void {
  if (!store.editable) return;
  const path = pathOf(id);
  const start = at ? { at } : {};
  if (path === 'title' || path === 'subtitle') return store.edit({ id, ...start });
  const element = store.element(id);
  if (!element) return;
  const texts = store.scene().texts.get(id) ?? [];
  const p = at && canvas ? canvas.at({ clientX: at.x, clientY: at.y }) : undefined;
  /** The part whose text is the nearest above and left of the pointer. */
  const partAt = (): number | undefined => {
    if (!p) return texts[0]?.part;
    const near = texts
      .map((text) => {
        const size = (text.style.sizePt * 2.54) / 72.27;
        const dy = text.baseline - size * 0.35 - p.y;
        const dx = p.x < text.x - 0.15 ? 100 + text.x - p.x : 0;
        return { part: text.part, far: Math.abs(dy) * 10 + dx + Math.max(0, p.x - text.x) * 0.01 };
      })
      .sort((a, b) => a.far - b.far);
    return near[0]?.part;
  };
  switch (element.kind) {
    case 'text':
    case 'list':
      return store.edit({ id, ...start });
    case 'block': {
      const inside = (element.children ?? []).find((child) => {
        const box = canvas?.boxOf(child.id);
        return !p || (box && p.y >= box.y - 0.1 && p.y <= box.y + box.height + 0.1);
      });
      return inside && p
        ? openEditor(store, canvas, inside.id, at)
        : store.edit({ id, part: 'title', ...start });
    }
    case 'table': {
      if (cellsOf(store.source, element).length === 0) return openLatex(store, element);
      const part = partAt() ?? 0;
      editedCell.set(store, { id, part });
      return store.edit({ id, part: String(part), ...start });
    }
    case 'titlepage': {
      const part = partAt();
      return part === undefined ? undefined : store.edit({ id, part: String(part), ...start });
    }
    case 'math':
      return store.setDialog({ kind: 'formula', id });
    case 'code':
      return store.setDialog({ kind: 'code', id });
    case 'tikz':
      if (element.figureIndex !== undefined) {
        store.flush();
        const { figureIndex } = element;
        void store.settled(async () => store.client.notify('editDiagram', { figureIndex }));
      }
      return;
    case 'image':
      return;
    default:
      return openLatex(store, element);
  }
}

/** The table cell that was edited last, where rows and columns are added. */
export const editedCell = new WeakMap<Store, { id: string; part: number }>();

function openLatex(store: Store, element: SlideElement): void {
  const { from, to } = element.innerRange;
  store.setDialog({
    kind: 'latex',
    source: store.source.slice(from, to),
    save: (value) => replaceInner(store, element.id, value, 'Edit LaTeX'),
  });
}

const DRAWN_MS = 10_000;

/** Opens the text field on something new as soon as TeX has said where it is, unless the person went on. */
export function editWhenDrawn(store: Store, editing: EditingText): void {
  const { slide } = store.state;
  const start = performance.now();
  const ready = () => {
    const scene = store.scene();
    return (scene.current || !scene.view) && !!placeOf(scene, editing, store.element(editing.id));
  };
  const check = () => {
    const { selection, editing: other } = store.state;
    const left =
      store.state.slide !== slide ||
      selection.length !== 1 ||
      selection[0] !== editing.id ||
      !!other ||
      performance.now() - start > DRAWN_MS;
    if (!left && !ready()) return;
    off();
    if (!left) store.edit(editing);
  };
  const off = store.subscribe(check);
  check();
}
