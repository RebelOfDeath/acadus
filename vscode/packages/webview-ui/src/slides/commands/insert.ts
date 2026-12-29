/** New things on a slide. */
import { iconPicture, pictureIcon } from '@acadus/tikz-engine/icons';
import { imageType, rasterizeSvg, toBase64 } from '../../tikz/images';
import type { CanvasController } from '../canvas/controller';
import {
  COMPONENTS,
  elementSource,
  type NewElement,
  type SlideElement,
  type SlideOperation,
} from '../engine';
import type { Point } from '../model/geometry';
import { type Shape, shapeSource, STARTER_DIAGRAM } from '../model/shapes';
import type { ImportedImage, ImportResult } from '../protocol';
import type { FoundIcon } from '../../tikz/protocol';
import type { Store } from '../store';
import { elementOf } from '../text/target';
import { newSlideFrom } from './deck';
import { perform, typed } from './perform';
import { editWhenDrawn } from './text';

interface Place {
  at?: { x: number; y: number; width: number };
  after?: string;
}

/**
 * Where something new goes: behind the selected element, or free on the slide when that is how the slide is made.
 * TeX arranges it otherwise, which keeps the document simple.
 */
export function placeFor(store: Store, width: number, height: number, point?: Point): Place {
  const { deck, slide } = store;
  if (!deck || !slide) return {};
  const free = (x: number, y: number) => ({
    at: {
      x: Math.max(0, Math.min(deck.widthCm - width, x)),
      y: Math.max(0, Math.min(deck.heightCm - height, y)),
      width,
    },
  });
  if (point) return free(point.x - width / 2, point.y - height / 2);
  const selected = store.selected[0];
  if (selected && !selected.placement) return { after: selected.id };
  if (slide.elements.length > 0 && slide.elements.every((element) => element.placement)) {
    // Each new one a little further down, so that it does not hide the last.
    const boxes = slide.elements.map((element) => element.placement!);
    let x = (deck.widthCm - width) / 2;
    let y = (deck.heightCm - height) / 2;
    while (boxes.some((box) => Math.abs(box.x - x) < 0.2 && Math.abs(box.y - y) < 0.2)) {
      x += 0.5;
      y += 0.5;
    }
    return free(x, y);
  }
  return {};
}

/** A picture, a diagram or a table that TeX arranges stands in the middle of a line of its own, as in the layouts. */
function centered(element: NewElement, { at, after }: Place): NewElement {
  if (at || (after?.split('/')[1] ?? '').includes('.')) return element;
  if (element.kind !== 'tikz' && element.kind !== 'table' && element.kind !== 'image')
    return element;
  const source = elementSource(element).replace(/\n(?=.)/g, '\n  ');
  return { kind: 'source', source: `\\begin{center}\n  ${source}\n\\end{center}` };
}

export function insert(
  store: Store,
  label: string,
  element: NewElement,
  place: Place,
): Promise<boolean> {
  return perform(store, label, (context) => insertion(store, element, place, context));
}

function insertion(
  store: Store,
  element: NewElement,
  place: Place,
  context: Parameters<Parameters<typeof perform>[2]>[0],
): SlideOperation[] {
  const { at, after } = place;
  return [
    {
      op: 'insertElement',
      slide: context.slide(store.state.slide),
      element: centered(element, place),
      ...(at ? { at } : {}),
      ...(after === undefined ? {} : { after: context.id(after) }),
    },
  ];
}

/** Inserts a text and opens it, with its placeholder selected. */
async function insertAndEdit(
  store: Store,
  label: string,
  element: NewElement,
  place: Place,
  part?: string,
): Promise<void> {
  if (!(await insert(store, label, element, place))) return;
  const [id] = store.state.selection;
  if (id !== undefined) editWhenDrawn(store, { id, ...(part === undefined ? {} : { part }) });
}

export const insertText = (store: Store) =>
  void insertAndEdit(store, 'Insert text', { kind: 'text', text: 'Text' }, placeFor(store, 6, 1));

export const insertList = (store: Store) =>
  void insertAndEdit(
    store,
    'Insert list',
    { kind: 'list', items: ['First point', 'Second point'] },
    placeFor(store, 7, 1.5),
  );

export const insertBlock = (store: Store) =>
  void insertAndEdit(
    store,
    'Insert block',
    { kind: 'block', title: 'Title', text: 'Text' },
    placeFor(store, 7, 2),
    'title',
  );

export const insertColumns = (store: Store) =>
  void insert(store, 'Insert columns', { kind: 'columns', columns: ['Left', 'Right'] }, {});

/** Puts a component of the catalog on this slide or on a new one behind it. */
export async function insertComponent(
  store: Store,
  id: string,
  onNewSlide: boolean,
): Promise<void> {
  const component = COMPONENTS.find((entry) => entry.id === id);
  if (!component) return;
  const { name, source, width, height } = component;
  if (onNewSlide || !store.slide) {
    const body = source.replace(/^(?=.)/gm, '  ');
    newSlideFrom(store, `\\begin{frame}{${name}}\n${body}\n\\end{frame}`);
    return;
  }
  const place = placeFor(store, Math.min(width, (store.deck?.widthCm ?? 16) - 1), height);
  // It is as wide as the slide, so it does not go into a column.
  const after = place.after?.replace(/^(\d+\/[^.]*)\..*$/, '$1');
  await insert(
    store,
    `Insert ${name.toLowerCase()}`,
    { kind: 'component', name: id },
    after === undefined ? place : { after },
  );
}

export function insertTable(store: Store, rows: number, columns: number, header: boolean): void {
  const cells = Array.from({ length: rows }, (_, row) =>
    Array.from({ length: columns }, (_c, column) => {
      if (row === 0) return header ? `Column ${column + 1}` : 'Text';
      return column === 0 ? `Row ${header ? row : row + 1}` : '';
    }),
  );
  void insertAndEdit(
    store,
    'Insert table',
    { kind: 'table', rows: cells, header },
    placeFor(store, Math.min(14, columns * 2.2), rows * 0.55),
    '0',
  );
}

export function insertSource(
  store: Store,
  kind: 'math' | 'code',
  source: string,
  label: string,
): void {
  const place = placeFor(store, kind === 'math' ? 6 : 9, 1.5);
  // Code makes the frame fragile, which moves the place behind another element.
  void insert(store, label, { kind: 'source', source }, kind === 'code' ? drop(place) : place);
}
const drop = ({ at }: Place): Place => (at ? { at } : {});

export async function insertDiagram(store: Store): Promise<void> {
  const element: NewElement = { kind: 'tikz', source: STARTER_DIAGRAM };
  if (!(await insert(store, 'Insert diagram', element, placeFor(store, 6.6, 1.1)))) return;
  const figureIndex = store.element(store.state.selection[0])?.figureIndex;
  if (figureIndex !== undefined) store.client.notify('editDiagram', { figureIndex });
}

export function drawShape(store: Store, canvas: CanvasController, shape: Shape): void {
  canvas.setTool({
    label: shape.label.toLowerCase(),
    line: shape.line ?? false,
    place(box, from, to) {
      const { source, box: at } = shapeSource(shape, box, from, to);
      void insert(store, `Draw ${shape.label.toLowerCase()}`, { kind: 'tikz', source }, { at });
    },
  });
}

/** Puts a value at the end of the selected text, or into a new text. */
export function insertValue(store: Store): void {
  const target = store.selected.length === 1 ? store.selected[0] : undefined;
  store.setDialog({
    kind: 'value',
    choose(id) {
      if (target?.kind === 'text' || target?.items)
        void perform(store, 'Insert value', (context) => {
          const element = context.id(target.id);
          const now = elementOf(context.text.deck.slides[Number(element.split('/')[0])], element);
          return [
            {
              op: 'insertValue',
              id,
              element,
              ...(now?.items ? { part: now.items.length - 1 } : {}),
            },
          ];
        });
      else
        void insert(
          store,
          'Insert value',
          { kind: 'text', text: `\\acadusvalue{${id}}` },
          placeFor(store, 4, 1),
        );
    },
  });
}

// Pictures

/** The size a picture gets: its own, but not more than fits well on a slide. */
function sizeOf(store: Store, image: ImportedImage): { width: number; height: number } {
  const { widthCm: page = 16, heightCm: tall = 9 } = store.deck ?? {};
  const width = image.widthCm > 0 ? image.widthCm : 6;
  const height = image.heightCm > 0 ? image.heightCm : 4;
  const scale = Math.min(1, (page * 0.6) / width, (tall * 0.55) / height);
  return { width: width * scale, height: height * scale };
}

function insertImages(
  store: Store,
  results: readonly ImportResult[],
  point?: Point,
): Promise<void> {
  const images = results.flatMap((result) => (result.ok ? [result.image] : []));
  const refused = results.find((result) => !result.ok);
  if (refused && !refused.ok) store.notify(refused.reason);
  const note = images.find((image) => image.note)?.note;
  if (note && !refused) store.notify(note);
  if (images.length === 0) return Promise.resolve();
  return perform(store, images.length === 1 ? 'Insert picture' : 'Insert pictures', (context) =>
    images.flatMap((image, i) => {
      const { width, height } = sizeOf(store, image);
      const near = point && { x: point.x + i * 0.5, y: point.y + i * 0.5 };
      const element: NewElement = { kind: 'image', name: image.path, width };
      return insertion(store, element, placeFor(store, width, height, near), context);
    }),
  ).then(() => undefined);
}

async function importFile(store: Store, file: File): Promise<ImportResult> {
  const mimeType = imageType(file);
  if (!mimeType) return { ok: false, reason: `${file.name} is not a PNG, JPEG, SVG or PDF file.` };
  const name = file.name || `picture.${mimeType.split('/')[1]}`;
  const send = async (as: string, type: string, data: Blob) =>
    store.client.request('importImage', {
      name: as,
      mimeType: type,
      dataBase64: await toBase64(data),
    });
  const result = await send(name, mimeType, file);
  if (!result.ok && 'needsRaster' in result)
    return send(name.replace(/\.svg$/i, '.png'), 'image/png', await rasterizeSvg(file));
  return result;
}

const failed = (error: unknown): ImportResult => ({
  ok: false,
  reason: error instanceof Error ? error.message : String(error),
});

export async function insertFiles(
  store: Store,
  files: readonly File[],
  point?: Point,
): Promise<void> {
  if (!store.editable || !store.slide) return;
  const results: ImportResult[] = [];
  for (const file of files) results.push(await importFile(store, file).catch(failed));
  await insertImages(store, results, point);
}

export async function pickImages(store: Store): Promise<void> {
  const results = await store.client.request('pickImages', {}).catch((error) => [failed(error)]);
  await insertImages(store, results);
}

export async function insertUris(store: Store, uris: string[], point?: Point): Promise<void> {
  const results = await store.client
    .request('importUris', { uris })
    .catch((error) => [failed(error)]);
  await insertImages(store, results, point);
}

export async function replaceImage(store: Store, id: string): Promise<void> {
  const results = await store.client.request('pickImages', {}).catch((error) => [failed(error)]);
  const [first] = results;
  if (!first) return;
  if (!first.ok) return store.notify(first.reason);
  await perform(store, 'Replace picture', (context) => [
    { op: 'setImage', element: context.id(id), name: first.image.path },
  ]);
}

// Icons

const ICON_CM = 1.5;
/** The color of the deck's theme, which another template changes with everything else. */
const ICON_COLOR = 'structure.fg';

const iconSource = ({ id, set, license, shape }: FoundIcon, size: number, color: string): string =>
  iconPicture(shape, { size, color, comment: `Icon ${id} (${set}, ${license} license)` });

/** The icon that an element is, when it is one and nothing else. */
export const iconOf = (store: Store, { kind, innerRange }: SlideElement) =>
  kind === 'tikz' ? pictureIcon(store.source.slice(innerRange.from, innerRange.to)) : undefined;

export async function insertIcon(store: Store, icon: FoundIcon): Promise<void> {
  const element: NewElement = { kind: 'tikz', source: iconSource(icon, ICON_CM, ICON_COLOR) };
  await insert(store, 'Insert icon', element, placeFor(store, ICON_CM, ICON_CM));
}

/** Puts an icon where a picture or another icon is, as large as fits into its box. */
export async function replaceWithIcon(store: Store, id: string, icon: FoundIcon): Promise<void> {
  const element = store.element(id);
  if (!element) return;
  const box = store.scene().boxes.get(id);
  const { width, height } = icon.shape;
  const size = box
    ? Math.max(width, height) * Math.min(box.width / width, box.height / height)
    : ICON_CM;
  const color = iconOf(store, element)?.color ?? ICON_COLOR;
  const source = iconSource(icon, Math.max(0.2, Math.round(size * 100) / 100), color);
  await perform(store, 'Replace with icon', (context) => [
    { op: 'setSource', element: context.id(id), source },
  ]);
}

// Parts of single kinds

export const setImage = (store: Store, id: string, change: { name?: string; options?: string }) =>
  void perform(store, 'Change picture', (context) => [
    { op: 'setImage', element: context.id(id), ...change },
  ]);

export const setBlockStyle = (store: Store, id: string, style: string) =>
  void perform(store, 'Change block style', (context) => [
    { op: 'setBlock', element: context.id(id), style },
  ]);

export const setBlockTitle = (store: Store, id: string, title: string) =>
  void perform(store, 'Change block title', (context) => [
    { op: 'setBlock', element: context.id(id), title: typed(title) },
  ]);

export const setColumnWidth = (store: Store, id: string, width: string) =>
  void perform(store, 'Change column width', (context) => [
    { op: 'setColumnWidth', element: context.id(id), width },
  ]);
