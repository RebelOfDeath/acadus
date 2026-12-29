// The operations of acadus_slides_edit. They are those of the slide engine, written so that each argument has one type.
import {
  applyOperations,
  type EditContext,
  type NewElement,
  type SlideEdit,
  SlideEditRefused,
  type SlideOperation,
} from '@acadus/slides';
import { ToolError } from '../../contracts';

/** An operation as an agent sends it. */
export type GivenOperation = { op: string } & Record<string, unknown>;

/** Operations that need to know where TeX puts an element. */
const NEEDS_POSITIONS = new Set([
  'moveElements',
  'placeElement',
  'placeSlide',
  'resizeElement',
  'alignElements',
  'distributeElements',
  'takeOut',
]);

/** An empty text takes these away. */
const REMOVABLE = new Set(['setTitle', 'setSubtitle', 'setNotes', 'setTransition']);

/** `at` is a number here. `to` of the other operations is a word. */
const GETS_NUMBER = new Set(['moveSlides', 'moveSection', 'moveRow', 'moveColumn']);

/** What each kind of a new element cannot do without. */
const CONTENT: Readonly<
  Record<NewElement['kind'], readonly (readonly [string, 'text' | 'list'])[]>
> = {
  text: [['text', 'text']],
  list: [['items', 'list']],
  image: [['name', 'text']],
  table: [['rows', 'list']],
  math: [['math', 'text']],
  code: [['code', 'text']],
  block: [
    ['title', 'text'],
    ['text', 'text'],
  ],
  columns: [['columns', 'list']],
  tikz: [['source', 'text']],
  component: [['name', 'text']],
  source: [['source', 'text']],
};

function checkContent(content: unknown): void {
  const given = (typeof content === 'object' && content !== null ? content : {}) as Record<
    string,
    unknown
  >;
  const kind = String(given['kind']);
  if (!Object.hasOwn(CONTENT, kind)) {
    throw new SlideEditRefused(
      `insertElement needs content with a kind: icon, ${Object.keys(CONTENT).join(', ')}.`,
    );
  }
  for (const [name, shape] of CONTENT[kind as NewElement['kind']]) {
    const value = given[name];
    const lines = Array.isArray(value) ? value : [];
    const ok =
      shape === 'text'
        ? typeof value === 'string'
        : Array.isArray(value) &&
          lines.every((entry) =>
            kind === 'table'
              ? Array.isArray(entry) && entry.every((cell) => typeof cell === 'string')
              : typeof entry === 'string',
          );
    if (ok) continue;
    const wanted =
      shape === 'text'
        ? 'a text'
        : kind === 'table'
          ? 'a list of lists of texts'
          : 'a list of texts';
    throw new SlideEditRefused(`New content of the kind ${kind} needs ${name}: ${wanted}.`);
  }
}

/** The engine's form of an operation. One that is in that form already stays as it is. */
export function toOperation(given: GivenOperation): SlideOperation {
  const { op } = given;
  const out: Record<string, unknown> = Object.fromEntries(
    Object.entries(given).filter(([, value]) => value !== null && value !== undefined),
  );
  const rename = (from: string, to: string): void => {
    if (out[from] === undefined || out[to] !== undefined) return;
    out[to] = out[from];
    delete out[from];
  };
  if (REMOVABLE.has(op)) {
    const name = op === 'setTransition' ? 'transition' : 'text';
    const value = given[name];
    if (value === null || (typeof value === 'string' && value.trim() === '')) out[name] = null;
  }
  if (GETS_NUMBER.has(op)) rename('at', 'to');
  if (op === 'addItem') rename('afterItem', 'after');
  if (op === 'setColumnWidth') rename('columnWidth', 'width');
  if (op === 'insertElement') {
    rename('content', 'element');
    checkContent(out['element']);
    const element = out['element'] as Record<string, unknown>;
    if (element['kind'] === 'table' && element['columnSpec'] !== undefined) {
      const { columnSpec, ...rest } = element;
      out['element'] = { columns: columnSpec, ...rest };
    }
    const { x, y, width } = out;
    const place = [x, y, width].filter((value) => value !== undefined);
    if (place.length > 0 && out['at'] === undefined) {
      if (place.length < 3 || place.some((value) => typeof value !== 'number')) {
        throw new SlideEditRefused('To place a new element, give x, y and width in cm.');
      }
      out['at'] = { x, y, width };
      for (const name of ['x', 'y', 'width']) delete out[name];
    }
  }
  return out as unknown as SlideOperation;
}

/** The slides whose positions the operations need. */
export function slidesToMeasure(operations: readonly GivenOperation[]): number[] {
  const slides = new Set<number>();
  for (const { op, slide, element, elements } of operations) {
    if (!NEEDS_POSITIONS.has(op)) continue;
    if (typeof slide === 'number') slides.add(slide);
    for (const id of [element, ...(Array.isArray(elements) ? (elements as unknown[]) : [])]) {
      const index = typeof id === 'string' ? Number.parseInt(id, 10) : NaN;
      if (Number.isInteger(index)) slides.add(index);
    }
  }
  return [...slides].sort((a, b) => a - b);
}

/** Applies all operations, or none and says which one was refused. */
export function applyGiven(
  source: string,
  given: readonly GivenOperation[],
  context: EditContext,
  onUnexpected: (error: unknown) => void,
): SlideEdit {
  const refused = (at: number, error: unknown): ToolError => {
    if (!(error instanceof SlideEditRefused)) onUnexpected(error);
    const reason = error instanceof Error ? error.message : String(error);
    return new ToolError(
      `Operation ${at + 1} (${given[at]?.op}) was refused: ${reason} Nothing was changed.`,
    );
  };
  const operations = given.map((operation, at) => {
    try {
      return toOperation(operation);
    } catch (error) {
      throw refused(at, error);
    }
  });
  try {
    return applyOperations(source, operations, context);
  } catch (error) {
    // The engine does not say which one it was. The first that fails after those before it is the one.
    for (let count = 1; count < operations.length; count++) {
      try {
        applyOperations(source, operations.slice(0, count), context);
      } catch (first) {
        throw refused(count - 1, first);
      }
    }
    throw refused(operations.length - 1, error);
  }
}
