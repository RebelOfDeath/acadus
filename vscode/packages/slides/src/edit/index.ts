/** All edits of a deck as operations, which the page and the agent tools share. */
import type { SlideEdit, SlideElement, StepRange, TextRange } from '../types';
import * as content from './content';
import * as items from './items';
import * as place from './place';
import * as preamble from './preamble';
import * as tables from './tables';
import * as slides from './slides';
import { type EditContext, EditState, type Origin, refuse } from './state';

/**
 * One change of a deck. Slides are counted from 0. Ids, indexes, offsets and ranges are those of the document as it
 * was before the first operation. Texts are LaTeX. Lengths are cm from the top left corner of the page.
 */
export type SlideOperation =
  // Slides
  | ({ op: 'addSlide' } & slides.NewSlide)
  | { op: 'duplicateSlide'; slide: number }
  /** `emptySections` takes the sections along that lose their last slide. */
  | { op: 'deleteSlides'; slides: number[]; emptySections?: boolean }
  /** The first of them gets the index `to` among all slides afterwards. */
  | { op: 'moveSlides'; slides: number[]; to: number }
  | { op: 'setTitle'; slide: number; text: string | null }
  | { op: 'setSubtitle'; slide: number; text: string | null }
  | { op: 'setSlideOption'; slide: number; option: string; on: boolean }
  | { op: 'setTransition'; slide: number; transition: string | null }
  | { op: 'setNotes'; slide: number; text: string | null }
  | { op: 'addSection'; slide: number; title: string }
  | { op: 'renameSection'; section: number; title: string }
  /** Its slides stay and join the section before. */
  | { op: 'deleteSection'; section: number }
  /** `to`: with its slides, to this number among the sections. `slide`: only its start, to before this slide. */
  | { op: 'moveSection'; section: number; to?: number; slide?: number }
  // Elements
  | {
      op: 'insertElement';
      slide: number;
      element: content.NewElement;
      /** Places it freely. Without it TeX arranges the element. */
      at?: { x: number; y: number; width: number };
      /** Id of the element it goes behind. */
      after?: string;
      /** Id of the column or block it goes into. */
      into?: string;
    }
  | { op: 'deleteElements'; elements: string[] }
  | { op: 'duplicateElements'; elements: string[] }
  | { op: 'reorderElement'; element: string; to: place.Order }
  // Position and size
  | { op: 'moveElements'; elements: string[]; by: { x: number; y: number } }
  | { op: 'placeElement'; element: string; x?: number; y?: number; width?: number }
  | { op: 'placeSlide'; slide: number }
  | { op: 'flowElements'; elements: string[] }
  /** Replaces the columns around an element by what is in them, each part placed where it is. */
  | { op: 'takeOut'; element: string }
  | ({ op: 'resizeElement'; element: string } & place.Resize)
  | { op: 'alignElements'; elements: string[]; edge: place.Edge; to?: 'selection' | 'slide' }
  | { op: 'distributeElements'; elements: string[]; axis: 'horizontal' | 'vertical' }
  // Text. `part` is an item, a paragraph or a cell, as `MeasuredText.part` counts them.
  | { op: 'setText'; element: string; text: string; part?: number }
  | { op: 'setSource'; element: string; source: string }
  | ({ op: 'formatText'; element: string; part?: number } & content.TextFormat)
  | ({ op: 'formatRange'; range: TextRange } & content.TextFormat)
  | { op: 'insertValue'; id: string; element: string; part?: number; at?: number }
  /** At an offset of the document. */
  | { op: 'insertValueAt'; id: string; offset: number }
  // Lists
  | ({ op: 'addItem'; element: string } & items.NewItem)
  | { op: 'removeItem'; element: string; item: number }
  | { op: 'indentItem'; element: string; item: number }
  | { op: 'outdentItem'; element: string; item: number }
  | { op: 'moveItem'; element: string; item: number; to: 'up' | 'down' }
  // Steps: ranges, or an overlay specification such as `2-`. Empty for always.
  | { op: 'setSteps'; element: string; item?: number; steps: StepRange[] | string }
  | { op: 'setOneByOne'; element: string; on: boolean }
  // Parts of single kinds
  | { op: 'setBlock'; element: string; title?: string; style?: string }
  | { op: 'setImage'; element: string; name?: string; options?: string }
  | { op: 'setColumnWidth'; element: string; width: string }
  // Tables. Rows and columns count from 0, in the table as the operations before left it.
  /** `row` is the number that the new row gets, at the end when absent. */
  | { op: 'insertRow'; element: string; row?: number; cells?: string[] }
  | { op: 'deleteRow'; element: string; row: number }
  /** `to` is the number that the row has afterwards. */
  | { op: 'moveRow'; element: string; row: number; to: number }
  /** Without `align` it is a column like the one before it. */
  | {
      op: 'insertColumn';
      element: string;
      column?: number;
      cells?: string[];
      align?: tables.ColumnAlign;
    }
  | { op: 'deleteColumn'; element: string; column: number }
  | { op: 'moveColumn'; element: string; column: number; to: number }
  | { op: 'alignColumn'; element: string; column: number; align: tables.ColumnAlign }
  // The deck
  | { op: 'setMetadata'; field: preamble.MetadataField; text: string }
  | ({ op: 'setTheme' } & preamble.ThemeChange)
  | { op: 'setAspectRatio'; ratio: string }
  | { op: 'addTikzLibraries'; libraries: string[] };

type Shape = 'number' | 'string' | 'boolean' | 'numbers' | 'strings' | 'object' | 'text or null';

/** What an operation cannot do without. Agents write operations by hand, so their shape is checked. */
const REQUIRED: Readonly<Record<SlideOperation['op'], Readonly<Record<string, Shape>>>> = {
  addSlide: {},
  duplicateSlide: { slide: 'number' },
  deleteSlides: { slides: 'numbers' },
  moveSlides: { slides: 'numbers', to: 'number' },
  setTitle: { slide: 'number', text: 'text or null' },
  setSubtitle: { slide: 'number', text: 'text or null' },
  setSlideOption: { slide: 'number', option: 'string', on: 'boolean' },
  setTransition: { slide: 'number', transition: 'text or null' },
  setNotes: { slide: 'number', text: 'text or null' },
  addSection: { slide: 'number', title: 'string' },
  renameSection: { section: 'number', title: 'string' },
  deleteSection: { section: 'number' },
  moveSection: { section: 'number' },
  insertElement: { slide: 'number', element: 'object' },
  deleteElements: { elements: 'strings' },
  duplicateElements: { elements: 'strings' },
  reorderElement: { element: 'string', to: 'string' },
  moveElements: { elements: 'strings', by: 'object' },
  placeElement: { element: 'string' },
  placeSlide: { slide: 'number' },
  flowElements: { elements: 'strings' },
  takeOut: { element: 'string' },
  resizeElement: { element: 'string' },
  alignElements: { elements: 'strings', edge: 'string' },
  distributeElements: { elements: 'strings', axis: 'string' },
  setText: { element: 'string', text: 'string' },
  setSource: { element: 'string', source: 'string' },
  formatText: { element: 'string' },
  formatRange: { range: 'object' },
  insertValue: { id: 'string', element: 'string' },
  insertValueAt: { id: 'string', offset: 'number' },
  addItem: { element: 'string', text: 'string' },
  removeItem: { element: 'string', item: 'number' },
  indentItem: { element: 'string', item: 'number' },
  outdentItem: { element: 'string', item: 'number' },
  moveItem: { element: 'string', item: 'number', to: 'string' },
  setSteps: { element: 'string' },
  setOneByOne: { element: 'string', on: 'boolean' },
  setBlock: { element: 'string' },
  setImage: { element: 'string' },
  setColumnWidth: { element: 'string', width: 'string' },
  insertRow: { element: 'string' },
  deleteRow: { element: 'string', row: 'number' },
  moveRow: { element: 'string', row: 'number', to: 'number' },
  insertColumn: { element: 'string' },
  deleteColumn: { element: 'string', column: 'number' },
  moveColumn: { element: 'string', column: 'number', to: 'number' },
  alignColumn: { element: 'string', column: 'number', align: 'string' },
  setMetadata: { field: 'string', text: 'string' },
  setTheme: {},
  setAspectRatio: { ratio: 'string' },
  addTikzLibraries: { libraries: 'strings' },
};

function hasShape(value: unknown, shape: Shape): boolean {
  switch (shape) {
    case 'numbers':
      return Array.isArray(value) && value.every((entry) => typeof entry === 'number');
    case 'strings':
      return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
    case 'object':
      return typeof value === 'object' && value !== null;
    case 'text or null':
      return value === null || typeof value === 'string';
    default:
      return typeof value === shape;
  }
}

function checkShape(operation: SlideOperation): void {
  const name = String((operation as { op?: unknown } | null)?.op);
  if (!Object.hasOwn(REQUIRED, name)) {
    refuse(`There is no operation ${name}. There are ${Object.keys(REQUIRED).join(', ')}.`);
  }
  const given = operation as unknown as Readonly<Record<string, unknown>>;
  for (const [key, shape] of Object.entries(REQUIRED[operation.op])) {
    if (hasShape(given[key], shape)) continue;
    const list = shape === 'numbers' || shape === 'strings';
    refuse(`${name} needs ${key}: ${list ? `a list of ${shape}` : `a ${shape}`}.`);
  }
}

const TITLE_PARTS = ['title', 'subtitle', 'author', 'institute', 'date'] as const;

function run(state: EditState, operation: SlideOperation): void {
  /** `3/title` and `3/subtitle` name texts that are no elements. */
  const titleOf = (id: string): ['title' | 'subtitle', number] | undefined => {
    const match = /^(\d+)\/(title|subtitle)$/.exec(id);
    return match ? [match[2] as 'title' | 'subtitle', Number(match[1])] : undefined;
  };
  const element = (id: string): SlideElement => {
    if (titleOf(id)) refuse('A slide title can only be set, formatted by a range, or deleted.');
    return state.element(id);
  };
  // `\\maketitle` outside a frame becomes one when something is done to it. Its texts are in the preamble.
  if (operation.op !== 'setText' && operation.op !== 'formatText') {
    const { element: one, elements: several = [] } = operation as {
      element?: unknown;
      elements?: string[];
    };
    for (const id of [...several, ...(typeof one === 'string' ? [one] : [])]) {
      if (!titleOf(id)) slides.asFrame(state, state.slideOf(state.element(id)));
    }
  }
  switch (operation.op) {
    case 'addSlide':
      return slides.addSlide(state, operation);
    case 'duplicateSlide':
      return slides.duplicateSlide(state, state.slide(operation.slide));
    case 'deleteSlides':
      return slides.deleteSlides(
        state,
        unique(operation.slides).map((i) => state.slide(i)),
        operation.emptySections === true,
      );
    case 'moveSlides':
      return slides.moveSlides(
        state,
        operation.slides.map((i) => state.slide(i)),
        operation.to,
      );
    case 'setTitle':
      return slides.setTitle(state, state.slide(operation.slide), 'title', operation.text);
    case 'setSubtitle':
      return slides.setTitle(state, state.slide(operation.slide), 'subtitle', operation.text);
    case 'setSlideOption':
      return slides.setSlideOption(
        state,
        state.slide(operation.slide),
        operation.option,
        operation.on,
      );
    case 'setTransition':
      return slides.setTransition(state, state.slide(operation.slide), operation.transition);
    case 'setNotes':
      return slides.setNotes(state, state.slide(operation.slide), operation.text);
    case 'addSection':
      return slides.addSection(state, state.slide(operation.slide), operation.title);
    case 'renameSection':
      return slides.renameSection(state, operation.section, operation.title);
    case 'deleteSection':
      return slides.deleteSection(state, operation.section);
    case 'moveSection':
      return slides.moveSection(state, operation.section, {
        ...(operation.to === undefined ? {} : { to: operation.to }),
        ...(operation.slide === undefined ? {} : { before: state.slide(operation.slide) }),
      });
    case 'insertElement': {
      const { at, after, into } = operation;
      return content.insertElement(state, state.slide(operation.slide), operation.element, {
        ...(at ? { at } : {}),
        ...(after === undefined ? {} : { after: element(after) }),
        ...(into === undefined ? {} : { into: element(into) }),
      });
    }
    case 'deleteElements':
      return content.deleteElements(state, operation.elements);
    case 'duplicateElements':
      return content.duplicateElements(state, operation.elements);
    case 'reorderElement':
      return place.reorderElement(state, operation.element, operation.to);
    case 'takeOut':
      return place.takeOut(state, operation.element);
    case 'moveElements':
      return place.moveElements(state, operation.elements, operation.by.x, operation.by.y);
    case 'placeElement':
      return place.placeElement(state, operation.element, operation);
    case 'placeSlide':
      return place.placeSlide(state, state.slide(operation.slide));
    case 'flowElements':
      return place.flowElements(state, operation.elements);
    case 'resizeElement':
      return place.resizeElement(state, operation.element, operation);
    case 'alignElements':
      return place.alignElements(
        state,
        operation.elements,
        operation.edge,
        operation.to ?? 'selection',
      );
    case 'distributeElements':
      return place.distributeElements(state, operation.elements, operation.axis);
    case 'setText': {
      const title = titleOf(operation.element);
      if (title) return slides.setTitle(state, state.slide(title[1]), title[0], operation.text);
      const target = element(operation.element);
      const field = target.kind === 'titlepage' ? TITLE_PARTS[operation.part ?? 0] : undefined;
      if (field) return preamble.setMetadata(state, field, operation.text);
      return content.setText(state, target, operation.text, operation.part);
    }
    case 'setSource':
      return content.setSource(state, element(operation.element), operation.source);
    case 'formatText':
      return content.formatElement(state, element(operation.element), operation, operation.part);
    case 'formatRange': {
      const { from, to } = operation.range;
      return content.formatRange(
        state,
        { from: state.offset(from), to: state.offset(to) },
        operation,
      );
    }
    case 'insertValue':
      return content.insertValue(
        state,
        element(operation.element),
        operation.id,
        operation.part,
        operation.at,
      );
    case 'insertValueAt':
      return content.insertValueAt(state, state.offset(operation.offset), operation.id);
    case 'addItem':
      return items.addItem(state, element(operation.element), operation);
    case 'removeItem':
      return items.removeItem(state, element(operation.element), operation.item);
    case 'indentItem':
      return items.indentItem(state, element(operation.element), operation.item);
    case 'outdentItem':
      return items.outdentItem(state, element(operation.element), operation.item);
    case 'moveItem':
      return items.moveItem(state, element(operation.element), operation.item, operation.to);
    case 'setSteps':
      return operation.item === undefined
        ? content.setSteps(state, element(operation.element), operation.steps)
        : content.setItemSteps(state, element(operation.element), operation.item, operation.steps);
    case 'setOneByOne':
      return content.setOneByOne(state, element(operation.element), operation.on);
    case 'setBlock':
      return content.setBlock(state, element(operation.element), operation);
    case 'setImage':
      return content.setImage(state, element(operation.element), operation);
    case 'setColumnWidth':
      return content.setColumnWidth(state, element(operation.element), operation.width);
    case 'insertRow':
      return tables.insertRow(state, element(operation.element), operation);
    case 'deleteRow':
      return tables.deleteRow(state, element(operation.element), operation.row);
    case 'moveRow':
      return tables.moveRow(state, element(operation.element), operation.row, operation.to);
    case 'insertColumn':
      return tables.insertColumn(state, element(operation.element), operation);
    case 'deleteColumn':
      return tables.deleteColumn(state, element(operation.element), operation.column);
    case 'moveColumn':
      return tables.moveColumn(state, element(operation.element), operation.column, operation.to);
    case 'alignColumn':
      return tables.alignColumn(
        state,
        element(operation.element),
        operation.column,
        operation.align,
      );
    case 'setMetadata':
      return preamble.setMetadata(state, operation.field, operation.text);
    case 'setTheme':
      return preamble.setTheme(state, operation);
    case 'setAspectRatio':
      return preamble.setAspectRatio(state, operation.ratio);
    case 'addTikzLibraries':
      return preamble.addLibraries(state, operation.libraries);
    default:
      return refuse(`There is no operation ${String((operation as { op: unknown }).op)}.`);
  }
}

/** Operations that bring in no source. Only the others may load packages for it. */
const ORIGINS: Readonly<Partial<Record<SlideOperation['op'], Origin>>> = {
  duplicateSlide: 'known',
  deleteSlides: 'known',
  moveSlides: 'known',
  deleteSection: 'known',
  moveSection: 'known',
  deleteElements: 'known',
  duplicateElements: 'known',
  reorderElement: 'known',
  removeItem: 'known',
  indentItem: 'known',
  outdentItem: 'known',
  moveItem: 'known',
  setSteps: 'known',
  setOneByOne: 'known',
  deleteRow: 'known',
  moveRow: 'known',
  deleteColumn: 'known',
  moveColumn: 'known',
  moveElements: 'placed',
  placeElement: 'placed',
  placeSlide: 'placed',
  flowElements: 'placed',
  takeOut: 'placed',
  resizeElement: 'placed',
  alignElements: 'placed',
  distributeElements: 'placed',
};

/** The TikZ libraries that the source in an operation needs. */
function librariesOf(operation: SlideOperation): string[] {
  switch (operation.op) {
    case 'addSlide':
      return preamble.tikzLibraries(`${operation.source ?? ''}\n${operation.body ?? ''}`);
    case 'insertElement':
      return preamble.tikzLibraries(content.elementSource(operation.element));
    case 'setSource':
      return preamble.tikzLibraries(operation.source);
    default:
      return [];
  }
}

const unique = (numbers: readonly number[]): number[] => [...new Set(numbers)];

/**
 * Applies operations in order as one edit. When one is refused, it throws `SlideEditRefused` and nothing is changed.
 * The preamble gets the packages that the new text needs.
 */
export function applyOperations(
  source: string,
  operations: readonly SlideOperation[],
  context: EditContext = {},
): SlideEdit {
  operations.forEach(checkShape);
  const state = new EditState(source, context);
  state.follow(
    operations.flatMap((operation) =>
      operation.op === 'formatRange'
        ? [operation.range.from, operation.range.to]
        : operation.op === 'insertValueAt'
          ? [operation.offset]
          : [],
    ),
  );
  for (const operation of operations) {
    state.origin = ORIGINS[operation.op] ?? 'new';
    run(state, operation);
  }
  preamble.addPackages(state);
  preamble.addLibraries(state, operations.flatMap(librariesOf));
  return state.edit();
}

type Operands<K extends SlideOperation['op']> = Omit<Extract<SlideOperation, { op: K }>, 'op'>;

const single =
  <K extends SlideOperation['op']>(op: K) =>
  (source: string, operands: Operands<K>, context: EditContext = {}): SlideEdit =>
    applyOperations(source, [{ op, ...operands } as unknown as SlideOperation], context);

// Each operation as a function: `setTitle(source, { slide: 0, text: 'Hello' })`.
export const addSlide = single('addSlide');
export const duplicateSlide = single('duplicateSlide');
export const deleteSlides = single('deleteSlides');
export const moveSlides = single('moveSlides');
export const setTitle = single('setTitle');
export const setSubtitle = single('setSubtitle');
export const setSlideOption = single('setSlideOption');
export const setTransition = single('setTransition');
export const setNotes = single('setNotes');
export const addSection = single('addSection');
export const renameSection = single('renameSection');
export const deleteSection = single('deleteSection');
export const moveSection = single('moveSection');
export const insertElement = single('insertElement');
export const deleteElements = single('deleteElements');
export const duplicateElements = single('duplicateElements');
export const reorderElement = single('reorderElement');
export const moveElements = single('moveElements');
export const placeElement = single('placeElement');
export const placeSlide = single('placeSlide');
export const flowElements = single('flowElements');
export const takeOut = single('takeOut');
export const resizeElement = single('resizeElement');
export const alignElements = single('alignElements');
export const distributeElements = single('distributeElements');
export const setText = single('setText');
export const setSource = single('setSource');
export const formatText = single('formatText');
export const formatRange = single('formatRange');
export const insertValue = single('insertValue');
export const insertValueAt = single('insertValueAt');
export const addItem = single('addItem');
export const removeItem = single('removeItem');
export const indentItem = single('indentItem');
export const outdentItem = single('outdentItem');
export const moveItem = single('moveItem');
export const setSteps = single('setSteps');
export const setOneByOne = single('setOneByOne');
export const setBlock = single('setBlock');
export const setImage = single('setImage');
export const setColumnWidth = single('setColumnWidth');
export const insertRow = single('insertRow');
export const deleteRow = single('deleteRow');
export const moveRow = single('moveRow');
export const insertColumn = single('insertColumn');
export const deleteColumn = single('deleteColumn');
export const moveColumn = single('moveColumn');
export const alignColumn = single('alignColumn');
export const setMetadata = single('setMetadata');
export const setTheme = single('setTheme');
export const setAspectRatio = single('setAspectRatio');

export const addTikzLibraries = single('addTikzLibraries');

export { emptySections } from './slides';
export { FONT_SIZES, type NewElement, type TextFormat } from './content';
export type { NewItem } from './items';
export type { Edge, Order, Resize } from './place';
export type { ColumnAlign } from './tables';
export type { MetadataField, ThemeChange } from './preamble';
export { type NewSlide, TRANSITIONS } from './slides';
export type { EditContext } from './state';
