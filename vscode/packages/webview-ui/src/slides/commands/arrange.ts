/** Position, size and order of elements. */
import type { CanvasController } from '../canvas/controller';
import { pickable } from '../canvas/controller';
import {
  applyOperations,
  type Box,
  type Order,
  parseDeck,
  type Slide,
  type SlideElement,
  SlideEditRefused,
  type SlideOperation,
} from '../engine';
import { aligned, type AlignMode, distributed } from '../model/geometry';
import type { PlanContext, Store } from '../store';
import { elementOf } from '../text/target';
import { pathOf } from '../views';
import { contextOf, perform } from './perform';

const isTitle = (id: string) => /^(sub)?title$/.test(pathOf(id));
const NONE = 0.005;

/** Gives the elements a position of their own first, with everything around them, so that nothing else moves. */
function placing(slide: Slide, ids: readonly string[]): SlideOperation[] {
  if (ids.every((id) => elementOf(slide, id)?.placement)) return [];
  // One element is enough to take a row of columns apart.
  const inColumns = new Map<string, string>();
  for (const id of ids) {
    const outer = slide.elements.find((element) => id.startsWith(`${element.id}.`));
    if (outer?.kind === 'columns') inColumns.set(outer.id, id);
  }
  // Taking something out places the slide as well.
  return inColumns.size === 0
    ? [{ op: 'placeSlide', slide: slide.index }]
    : [...inColumns.values()].map((element) => ({ op: 'takeOut', element }));
}

/** Runs `make` on elements that have a position, as one undo step. */
function placeAnd(
  store: Store,
  label: string,
  ids: readonly string[],
  make: (id: (id: string) => string, placed: (id: string) => SlideElement) => SlideOperation[],
): Promise<boolean> {
  store.flush();
  // Elements that are already in place stay selected with the ones that move.
  const { selection } = store.state;
  const selected = ids.every((id) => selection.includes(id)) ? selection : ids;
  return store.transact(label, (context: PlanContext) => {
    const { text } = context;
    const now = ids.map((id) => context.id(id));
    const index = Number(now[0]!.split('/')[0]);
    const slide = text.deck.slides[index]!;
    const engine = contextOf(store, text, index);
    const first = placing(slide, now);
    const leaves = first[0]?.op === 'takeOut';
    const operations = make(
      (id) => context.id(id),
      (id) => {
        const known = elementOf(slide, context.id(id));
        if (known?.placement) return known;
        const made = applyOperations(text.source, first, engine);
        const places = engine.preamble === undefined ? {} : { preamble: engine.preamble };
        const [at] = leaves ? (made.select ?? []) : [context.id(id)];
        const element = elementOf(parseDeck(made.source, places).slides[index], at ?? '');
        if (!element?.placement)
          throw new SlideEditRefused(
            'TeX has not drawn this element yet, so it cannot be moved. Try again in a moment.',
          );
        return element;
      },
    );
    const edit = applyOperations(text.source, [...first, ...operations], engine);
    // Only what leaves its columns gets another id.
    return leaves ? edit : { ...edit, select: selected.map((id) => context.id(id)) };
  });
}

/** Moves elements to new boxes. */
export function moveElements(store: Store, boxes: ReadonlyMap<string, Box>): Promise<boolean> {
  const from = store.scene().boxes;
  const by = new Map(
    [...boxes].flatMap(([id, box]) => {
      const old = from.get(id);
      if (!old || isTitle(id)) return [];
      const x = box.x - old.x;
      const y = box.y - old.y;
      return Math.abs(x) < NONE && Math.abs(y) < NONE ? [] : [[id, { x, y }] as const];
    }),
  );
  if (by.size === 0) return Promise.resolve(false);
  return placeAnd(store, by.size === 1 ? 'Move element' : 'Move elements', [...by.keys()], (now) =>
    [...by].map(([id, delta]) => ({ op: 'moveElements', elements: [now(id)], by: delta })),
  );
}

/** Kinds that are as wide as what is in them. */
const OWN_WIDTH: ReadonlySet<string> = new Set(['image', 'tikz', 'table']);

export function resizeElement(
  store: Store,
  id: string,
  to: Box,
  from: Box,
  setsHeight: boolean,
): Promise<boolean> {
  const element = store.element(id);
  if (!element) return Promise.resolve(false);
  const own = OWN_WIDTH.has(element.kind);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const sameRatio = Math.abs(to.width / to.height / (from.width / from.height) - 1) < 0.01;
  const height = setsHeight && element.kind === 'image' && !sameRatio ? { height: to.height } : {};
  const still = Math.abs(dx) < NONE && Math.abs(dy) < NONE;
  // A picture that TeX arranges keeps its place when only its size changes.
  if (own && still && !element.placement)
    return perform(store, 'Resize element', (context) => [
      { op: 'resizeElement', element: context.id(id), width: to.width, ...height },
    ]);
  return placeAnd(store, 'Resize element', [id], (now, placed) => {
    const { placement } = placed(id);
    return [
      {
        op: 'resizeElement',
        element: now(id),
        x: own ? to.x : placement!.x + dx,
        y: placement!.y + dy,
        width: own ? to.width : Math.max(0.5, placement!.width + to.width - from.width),
        ...height,
      },
    ];
  });
}

function boxesOf(store: Store, canvas: CanvasController): { ids: string[]; boxes: Box[] } {
  const found = store.state.selection.flatMap((id) => {
    const box = isTitle(id) ? undefined : canvas.boxOf(id);
    return box ? [{ id, box }] : [];
  });
  return { ids: found.map(({ id }) => id), boxes: found.map(({ box }) => box) };
}

const shiftTo = (
  store: Store,
  { ids, boxes }: { ids: string[]; boxes: Box[] },
  places: readonly { x: number; y: number }[],
) => void moveElements(store, new Map(ids.map((id, i) => [id, { ...boxes[i]!, ...places[i]! }])));

export function alignElements(store: Store, canvas: CanvasController, mode: AlignMode): void {
  const chosen = boxesOf(store, canvas);
  if (chosen.ids.length > 0) shiftTo(store, chosen, aligned(chosen.boxes, mode, canvas.size));
}

export function distributeElements(store: Store, canvas: CanvasController, axis: 'x' | 'y'): void {
  const chosen = boxesOf(store, canvas);
  if (chosen.ids.length > 2) shiftTo(store, chosen, distributed(chosen.boxes, axis));
}

export function orderElements(store: Store, to: Order): void {
  const ids = store.state.selection
    .filter((id) => !isTitle(id))
    .sort((a, b) => (store.element(a)?.range.from ?? 0) - (store.element(b)?.range.from ?? 0));
  if (ids.length === 0) return;
  // From the end or from the start, so that the elements keep their order among each other.
  const down = to === 'back' || to === 'forward';
  void perform(store, 'Change order', (context) =>
    (down ? [...ids].reverse() : ids).map((id) => ({
      op: 'reorderElement',
      element: context.id(id),
      to,
    })),
  );
}

/** Gives placed elements back to TeX. */
export function releaseElements(store: Store): void {
  const ids = store.selected.filter((element) => element.placement).map((element) => element.id);
  if (ids.length > 0)
    void perform(store, 'Let TeX arrange', (context) => [
      { op: 'flowElements', elements: ids.map((id) => context.id(id)) },
    ]);
}

export function removeElements(
  store: Store,
  ids: readonly string[] = store.state.selection,
): Promise<boolean> {
  if (ids.length === 0) return Promise.resolve(false);
  const wanted = [...ids];
  return perform(store, wanted.length === 1 ? 'Delete element' : 'Delete elements', (context) => [
    { op: 'deleteElements', elements: wanted.map((id) => context.id(id)) },
  ]);
}

export function duplicateElements(store: Store): void {
  const ids = store.state.selection.filter((id) => !isTitle(id));
  if (ids.length > 0)
    void perform(store, 'Duplicate', (context) => [
      { op: 'duplicateElements', elements: ids.map((id) => context.id(id)) },
    ]);
}

export function selectAll(store: Store): void {
  const { slide } = store;
  if (slide) store.select(pickable(slide.elements).map((element) => element.id));
}

/** Selects the next element in reading order. False at the ends, where Tab goes on through the page. */
export function selectNext(store: Store, step: 1 | -1): boolean {
  const { slide } = store;
  if (!slide) return false;
  const ids = [
    ...(['title', 'subtitle'] as const)
      .filter((part) => slide[part])
      .map((part) => `${slide.index}/${part}`),
    ...pickable(slide.elements)
      .map((element) => element.id)
      .reverse(),
  ];
  const [current] = store.state.selection;
  const at = current === undefined ? (step > 0 ? -1 : ids.length) : ids.indexOf(current);
  const next = ids[at + step];
  if (next === undefined) return false;
  store.select([next]);
  return true;
}
