/** Where elements stand on the page: `textblock*`, sizes, order, and lining elements up. */
import { inlineRuns, textSizePt } from '../text';
import { boxCommand, splitOptions, textParts } from '../parse';
import type { Box, MeasuredText, Slide, SlideElement, TextChange, TextRange } from '../types';
import { cm, indentAt, inComment, insertAt, lineEnd, lineStart, startsLine, remove } from './lines';
import { type EditState, type Moved, refuse } from './state';

const CM_PER_PT = 2.54 / 72.27;

const isPlaced = (element: SlideElement): boolean => element.placement !== undefined;

/** The arguments of `textblock*`. */
export const blockArguments = (x: number, y: number, width: number): string =>
  `{${cm(width)}}(${cm(x)},${cm(y)})`;

/** Kinds whose content has a width of its own, so that the block is as wide as it is. */
const OWN_WIDTH: ReadonlySet<string> = new Set(['image', 'tikz', 'table']);

/** How high the first line of a text is above its baseline, in points. */
function ascent(state: EditState, range: TextRange | undefined, line: MeasuredText): number {
  const { sizePt } = line.style;
  if (!range) return 0.7 * sizePt;
  const room = Math.max(8, Math.floor(line.lineWidth / (sizePt * CM_PER_PT * 0.5)));
  let height = 0;
  let length = 0;
  for (const run of inlineRuns(state.source.slice(range.from, range.to)).runs) {
    const [text = '', ...more] = run.text.slice(0, room - length).split(/[\n\u2029]/);
    const size = run.sizePt ?? (run.size ? textSizePt(run.size, classSize(state)) : sizePt);
    height = Math.max(height, (run.math ? 0.694 : ascender(text)) * size);
    length += run.text.length;
    if (more.length > 0 || length >= room) break;
  }
  return height === 0 ? 0.7 * sizePt : height;
}

/** The height of the highest letter of a text, as a part of the size of the font. */
function ascender(text: string): number {
  if (text === '') return 0;
  if (/[()[\]{}|/$%]/.test(text)) return 0.75;
  if (/[A-Zbdfhkl\u00c0-\uffff"'?!]/.test(text)) return 0.694;
  if (/[0-9ij]/.test(text)) return 0.66;
  return text.includes('t') ? 0.571 : 0.444;
}

const classSize = (state: EditState): number => {
  const head =
    state.context.preamble ?? state.source.slice(0, Math.max(0, state.deck.documentStart));
  return Number(/\\documentclass\s*\[[^\]]*\b(\d+)pt\b/.exec(head)?.[1] ?? 11);
};

interface Spot {
  x: number;
  y: number;
  width: number;
}

/** The space above a list, and above a formula with several rows, in points. */
const ABOVE_LIST = 3;
const ABOVE_ROWS = 15;
/** The least distance between two lines, which TeX keeps above a formula or a high box. */
const LINE_SKIP = 1;
/** From the top of a block of Beamer to the baseline of its title, unless the theme draws a high box around it. */
const BLOCK_TITLE = 15;

/** The space that a theme puts between paragraphs, in points. Beamer itself has none. */
function paragraphSkip(state: EditState): number {
  const { source, deck, context } = state;
  const head = context.preamble ?? source.slice(0, Math.max(0, deck.documentStart));
  const set = [...head.matchAll(/\\parskip\}?\s*[={]?\s*(\d+(?:\.\d+)?)pt/g)].at(-1);
  if (set) return Number(set[1]);
  return isMetropolis(state) ? classSize(state) / 2 : 0;
}

const isMetropolis = (state: EditState): boolean =>
  /^(metropolis|moloch)$/.test(state.deck.theme.theme ?? '');

/** The top of an element as TeX would set it at the start of a block, in cm from the top of the page. */
function contentTop(state: EditState, element: SlideElement, id: string, box: Box): number {
  const line = state.firstLine(id);
  const top = state.top(id);
  const source = state.source.slice(element.range.from, element.range.to);
  const skip = paragraphSkip(state);
  // LaTeX puts the space of a list around text that an environment centers.
  const around = /^\\begin\s*\{(center|flushleft|flushright)\}/.test(source)
    ? classSize(state) - 2 + skip
    : 0;
  if (line && element.kind === 'text') {
    const range = textParts(state.source, element)[0];
    return line.baseline - (ascent(state, range, line) + around) * CM_PER_PT;
  }
  if (line && element.kind === 'list') {
    const height = ascent(state, element.items?.[0]?.textRange, line);
    return line.baseline - (height + ABOVE_LIST + skip) * CM_PER_PT;
  }
  if (element.kind === 'math') {
    if (top !== undefined) return top;
    const rows = /\\begin\s*\{(align|gather|multline|flalign|alignat|eqnarray)/.test(source);
    return box.y - (rows ? ABOVE_ROWS : LINE_SKIP) * CM_PER_PT;
  }
  if (line && element.block && top !== undefined) {
    const { baseline } = line;
    // A low title stands one line below the text before it, a high one right below the space.
    const low = (baseline - top) / CM_PER_PT < BLOCK_TITLE + 4.9;
    if (isMetropolis(state)) return baseline - (BLOCK_TITLE - 0.8) * CM_PER_PT;
    return low ? baseline - BLOCK_TITLE * CM_PER_PT : top + LINE_SKIP * CM_PER_PT;
  }
  return (top ?? box.y) - (top === undefined ? around : 0) * CM_PER_PT;
}

/** The top of a row of columns, which depends on how their contents are lined up. */
function columnsTop(state: EditState, element: SlideElement, box: Box): number {
  const source = state.source.slice(element.innerRange.from, element.innerRange.to);
  const options = /^\\begin\s*\{columns\}\s*(?:<[^>]*>)?\s*\[([^\]]*)\]/.exec(source)?.[1] ?? '';
  // `T` puts the content 1ex above the line on which the columns stand.
  const raised = splitOptions(options).includes('T') ? 4.9 : 0;
  const tops = (element.children ?? []).flatMap((column) => {
    const start = state.firstId(column);
    const top = start && state.top(start);
    if (typeof top === 'number') return [top];
    const first = column.children?.[0];
    const id = first && state.firstId(first);
    const inside = state.box(id);
    return first && id && inside ? [contentTop(state, first, id, inside) + raised * CM_PER_PT] : [];
  });
  return tops.length > 0 ? Math.min(...tops) : box.y + raised * CM_PER_PT;
}

/** The block that shows an element where TeX put it. */
function spotOf(state: EditState, element: SlideElement, id: string, box: Box): Spot {
  if (OWN_WIDTH.has(element.kind)) return { x: box.x, y: box.y, width: box.width };
  const y =
    element.kind === 'columns'
      ? columnsTop(state, element, box)
      : contentTop(state, element, id, box);
  return { ...marginOf(state, id), y };
}

/** The left edge and the width of the text on a slide, from what TeX set across all of it. */
function marginOf(state: EditState, id: string): { x: number; width: number } {
  const slide = Number(id.split('/')[0]);
  const { measurements } = state.context;
  const paper = measurements?.widthCm ?? state.deck.widthCm;
  const wide = (measurements?.pages ?? []).flatMap((page) =>
    Object.entries(page.boxes).flatMap(([key, box]) =>
      /^\d+\/\d+$/.test(key) && box.width > paper / 2 && state.wasWide(key)
        ? [{ slide: page.slide, box }]
        : [],
    ),
  );
  const own = wide.filter((entry) => entry.slide === slide);
  const box = (own[0] ?? wide[0])?.box;
  return box ? { x: box.x, width: box.width } : { x: 1, width: paper - 2 };
}

const RELATIVE = /\\(text|line|column)width/;

/** The options of an image with its measured size where they depend on the width of the text. */
function fixedOptions(options: string, box: Box): string {
  return splitOptions(options)
    .map((option) => {
      if (!RELATIVE.test(option)) return option;
      const key = option.split('=')[0]?.trim();
      return key === 'width' || key === 'height' ? `${key}=${cm(box[key])}` : option;
    })
    .join(',');
}

/** What `\\begin{center}` holds, when it is all that stands around a picture or a table. */
function centerAround(source: string, element: SlideElement): TextRange | undefined {
  const { from, to } = element.range;
  const match = /^\\begin\s*\{center\}\s*([\s\S]*?)\s*\\end\s*\{center\}$/.exec(
    source.slice(from, to),
  );
  if (!match) return undefined;
  const start = from + match[0].indexOf(match[1] as string, '\\begin{center}'.length - 1);
  return { from: start, to: start + (match[1] as string).length };
}

/** Puts `textblock*` around an element. The text of the element stays as it is. */
export function wrapChanges(source: string, range: TextRange, spot: Spot): TextChange[] {
  const indent = indentAt(source, range.from);
  const open = `\\begin{textblock*}${blockArguments(spot.x, spot.y, spot.width)}`;
  const own = startsLine(source, range.from);
  const rest = source.slice(range.to, lineEnd(source, range.to));
  return [
    insertAt(range.from, `${own ? '' : `\n${indent}`}${open}\n${indent}`),
    insertAt(
      range.to,
      `\n${indent}\\end{textblock*}${/^\s*(%.*)?$/.test(rest) ? '' : `\n${indent}`}`,
    ),
  ];
}

/**
 * Places all elements that TeX arranges at the positions where it put them, so that moving one of them moves no other.
 */
export function placeSlide(state: EditState, slide: Slide, but?: SlideElement): void {
  // A title page fills the slide by itself, so there is no block that would show it in the same place.
  const flow = slide.elements.filter(
    (element) => !isPlaced(element) && element.kind !== 'titlepage' && element.id !== but?.id,
  );
  if (flow.length === 0) return;
  if (slide.options.some((option) => /^(shrink|allowframebreaks)/.test(option))) {
    refuse('Elements of a slide that shrinks or breaks over pages cannot be placed freely.');
  }
  const changes: TextChange[] = [];
  let measured = 0;
  for (const element of flow) {
    const id = state.firstId(element);
    const box = state.box(id);
    // What shows nothing has no box. It can stay, since a placed element takes no room.
    if (!box || !id) {
      if (!id && element.kind !== 'raw') {
        refuse('A new element has to be compiled before the elements around it can be moved.');
      }
      continue;
    }
    measured++;
    const spot = spotOf(state, element, id, box);
    const center = OWN_WIDTH.has(element.kind) ? centerAround(state.source, element) : undefined;
    if (center) {
      // In a block as wide as the picture there is nothing to center, and the environment would add space.
      const indent = indentAt(state.source, element.range.from);
      changes.push(
        {
          range: { from: element.range.from, to: center.from },
          text: `\\begin{textblock*}${blockArguments(spot.x, spot.y, spot.width)}\n${indent}  `,
        },
        { range: { from: center.to, to: element.range.to }, text: `\n${indent}\\end{textblock*}` },
      );
    } else changes.push(...wrapChanges(state.source, element.range, spot));
    const { image } = element;
    if (image?.optionsRange && RELATIVE.test(image.options)) {
      changes.push({ range: image.optionsRange, text: fixedOptions(image.options, box) });
    }
  }
  if (measured === 0) {
    refuse('The slide has to be compiled before its elements can be placed.');
  }
  state.apply(changes);
}

/** Places what an operation moves, with everything else that TeX arranges on the same slides. */
function placed(state: EditState, ids: readonly string[]): void {
  for (const id of ids) {
    const element = state.element(id);
    if (isPlaced(element)) continue;
    if (element.kind === 'titlepage') {
      refuse('The title page fills its slide and cannot be moved. Move the other elements.');
    }
    const parent = state.parentOf(element);
    if (parent) {
      const outer = outermost(state, element);
      const name = state.firstId(outer) ?? outer.id;
      const inside = outer.kind === 'columns' ? 'columns' : `a ${outer.kind}`;
      refuse(
        `Element ${id} is inside ${inside}. Move ${name}, which holds it${outer.kind === 'columns' ? ', or use takeOut first' : ''}.`,
      );
    }
    placeSlide(state, state.slideOf(element));
    if (!isPlaced(state.element(id)))
      refuse(`TeX did not say where element ${id} is, so it cannot be moved.`);
  }
}

/** The element of the slide itself that holds this one. */
function outermost(state: EditState, element: SlideElement): SlideElement {
  for (let parent = state.parentOf(element); parent; parent = state.parentOf(element)) {
    element = parent;
  }
  return element;
}

const KEEPS_LINES = /\\begin\s*\{(?:verbatim|Verbatim|lstlisting|minted|semiverbatim)/;
/** What may stand between the elements of columns and means nothing without them. */
const COLUMN_SPACE =
  /\\(?:begin|end)\s*\{columns?\}(?:\s*\[[^\]]*\])?|\\column(?![A-Za-z])(?:\s*\[[^\]]*\])?|\\(?:hfill|hfil|vfill|vfil|smallskip|medskip|bigskip|quad|qquad|par)(?![A-Za-z])|\\[hv]space\*?\s*\{[^{}]*\}/g;

/**
 * Replaces the columns around an element by what is in them, each part at the place where TeX put it. The other
 * elements of the slide are placed too, so that nothing moves.
 */
export function takeOut(state: EditState, id: string): void {
  const inner = state.element(id);
  const outer = outermost(state, inner);
  if (outer.kind !== 'columns' || outer.id === inner.id) {
    refuse(
      outer.id === inner.id
        ? `Element ${id} is not inside columns.`
        : `Element ${id} is inside a ${outer.kind}, which draws it. Move ${state.firstId(outer) ?? outer.id}.`,
    );
  }
  const columnsId = state.firstId(outer) ?? outer.id;
  if (!isPlaced(outer)) placeSlide(state, state.slideOf(outer), outer);
  const columns = state.element(columnsId);
  const { source } = state;
  const { placement } = columns;
  const whole = columns.range;
  const base = indentAt(source, whole.from);
  // Columns that were moved took along what they hold.
  const shift = state.shiftOf(columnsId);
  const parts: { child: SlideElement; id: string; column: Box }[] = [];
  const collect = (element: SlideElement, room?: Box): void => {
    if (element.overlay !== undefined) {
      refuse('These columns appear on some steps only, so nothing can be taken out of them.');
    }
    for (const child of element.children ?? []) {
      const own = state.firstId(child);
      const box = state.box(own);
      if (child.kind === 'column' || child.kind === 'columns') {
        if (child.kind === 'column' && !box && (child.children ?? []).length > 0) unmeasured();
        collect(child, child.kind === 'column' ? box : room);
      } else if (own && box && room) parts.push({ child, id: own, column: room });
      else unmeasured();
    }
  };
  collect(columns);

  const pieces: (string | TextRange)[] = [];
  const line = (text: string): void => {
    if (pieces.length > 0) pieces.push(`\n${base}`);
    pieces.push(text);
  };
  let at = placement ? placement.argsRange.to : whole.from;
  /** Comments stay. Anything else between the elements would get lost. */
  const gap = (to: number, before?: Box): void => {
    let rest = '';
    for (const text of source.slice(at, to).split('\n')) {
      const comment = /(?<!\\)%.*$/.exec(text);
      rest += `${text.slice(0, comment?.index)}\n`;
      if (comment && comment[0].length > 1) line(comment[0]);
    }
    // Pictures and tables are placed where they are, centered or not.
    if (parts.every(({ child, column }) => column !== before || OWN_WIDTH.has(child.kind))) {
      rest = rest.replace(/\\centering(?![A-Za-z])/g, ' ');
    }
    rest = rest.replace(COLUMN_SPACE, ' ').replace(/\{[^{}]*\}/g, (group) =>
      // The width of a column.
      /^\{[\s\d.]*(?:\\?[A-Za-z]+)?\s*\}$/.test(group) ? ' ' : group,
    );
    if (/[^\s~]/.test(rest)) {
      refuse(
        `These columns hold ${rest.trim().split(/\s+/)[0]} between their elements, so nothing can be taken out. Change the source.`,
      );
    }
  };
  for (const { child, id: own, column } of parts) {
    gap(child.range.from, column);
    at = child.range.to;
    if (isPlaced(child)) {
      line('');
      pieces.push(...reindented(source, child.range, base));
      continue;
    }
    const box = state.box(own) as Box;
    const spot = spotOf(state, child, own, box);
    spot.y += shift.y;
    if (!OWN_WIDTH.has(child.kind)) Object.assign(spot, { x: column.x, width: column.width });
    spot.x += shift.x;
    state.shift(own, shift.x, shift.y);
    line(`\\begin{textblock*}${blockArguments(spot.x, spot.y, spot.width)}\n${base}  `);
    const center = OWN_WIDTH.has(child.kind) ? centerAround(source, child) : undefined;
    const range = center ?? child.range;
    const { image } = child;
    if (image?.optionsRange && RELATIVE.test(image.options)) {
      pieces.push(
        ...reindented(source, { from: range.from, to: image.optionsRange.from }, `${base}  `),
        fixedOptions(image.options, box),
        ...reindented(source, { from: image.optionsRange.to, to: range.to }, `${base}  `),
      );
    } else pieces.push(...reindented(source, range, `${base}  `));
    pieces.push(`\n${base}\\end{textblock*}`);
  }
  gap(placement ? source.lastIndexOf('\\end', whole.to) : whole.to);

  const change: TextChange = { range: whole, text: '' };
  const moved: Moved[] = [];
  for (const piece of pieces) {
    if (typeof piece === 'string') change.text += piece;
    else {
      moved.push({ range: piece, change, offset: change.text.length });
      change.text += source.slice(piece.from, piece.to);
    }
  }
  state.apply([change], moved);
  state.select([state.element(id)]);
}

const unmeasured = (): never =>
  refuse('The slide has to be compiled before something can be taken out of its columns.');

/** The lines of a range with another indentation, as text and ranges that go along. */
function reindented(source: string, range: TextRange, indent: string): (string | TextRange)[] {
  if (KEEPS_LINES.test(source.slice(range.from, range.to))) return [range];
  const was = indentAt(source, range.from);
  const out: (string | TextRange)[] = [];
  let { from } = range;
  while (from < range.to) {
    const end = source.indexOf('\n', from);
    const to = end < 0 || end >= range.to ? range.to : end + 1;
    out.push({ from, to });
    from = to;
    if (from < range.to && source.startsWith(was, from) && !/^[ \t]*\n/.test(source.slice(from))) {
      out.push(indent);
      from += was.length;
    }
  }
  return out;
}

function write(state: EditState, spots: readonly { id: string; spot: Partial<Spot> }[]): void {
  const changes = spots.map(({ id, spot }): TextChange => {
    const { placement } = state.element(id);
    if (!placement) refuse(`Element ${id} is not placed freely.`);
    const { x = placement.x, y = placement.y, width = placement.width } = spot;
    if (width <= 0.05) refuse('An element cannot be that narrow.');
    state.shift(id, x - placement.x, y - placement.y);
    return { range: placement.argsRange, text: blockArguments(x, y, width) };
  });
  state.apply(changes);
}

export function moveElements(
  state: EditState,
  ids: readonly string[],
  dx: number,
  dy: number,
): void {
  if (ids.length === 0) refuse('Name the elements to move.');
  const unique = [...new Set(ids)];
  placed(state, unique);
  write(
    state,
    unique.map((id) => {
      const { x, y } = state.element(id).placement as Spot;
      return { id, spot: { x: x + dx, y: y + dy } };
    }),
  );
  state.select(unique.map((id) => state.element(id)));
}

/** Puts the top left corner of an element at a position. */
export function placeElement(
  state: EditState,
  id: string,
  to: { x?: number; y?: number; width?: number },
): void {
  const element = state.element(id);
  const before = isPlaced(element);
  if (!before && !state.box(id) && !state.parentOf(element) && element.kind !== 'titlepage') {
    // Without measurements one element can still be placed when all its numbers are given.
    const { x, y, width } = to;
    if (x === undefined || y === undefined || width === undefined) {
      refuse(
        'The slide has to be compiled before this element can be placed. Or give x, y and width.',
      );
    }
    state.apply(wrapChanges(state.source, element.range, { x, y, width }));
    state.select([state.element(id)]);
    return;
  }
  placed(state, [id]);
  const spot = state.element(id).placement as Spot;
  // The block is not where the element shows, for example around a centered picture.
  const box = state.box(id);
  write(state, [
    {
      id,
      spot: {
        ...(to.x === undefined ? {} : { x: spot.x + to.x - (box?.x ?? spot.x) }),
        ...(to.y === undefined ? {} : { y: spot.y + to.y - (box?.y ?? spot.y) }),
        ...(to.width === undefined ? {} : { width: to.width }),
      },
    },
  ]);
  state.select([state.element(id)]);
}

/** Gives elements back to TeX, which arranges them in the order of the source. */
export function flowElements(state: EditState, ids: readonly string[]): void {
  for (const id of ids) {
    const element = state.element(id);
    const { placement, range } = element;
    if (!placement) continue;
    const { source } = state;
    const open = source.lastIndexOf('\\begin', placement.argsRange.from);
    const close = source.lastIndexOf('\\end', range.to);
    const gap = (from: number, to: number): TextRange => {
      while (from > range.from && /[ \t]/.test(source[from - 1] ?? '')) from--;
      while (to < close && /\s/.test(source[to] ?? '')) to++;
      return { from, to };
    };
    const start = gap(open, placement.argsRange.to);
    let end = close;
    while (end > start.to && /\s/.test(source[end - 1] ?? '')) end--;
    // An overlay command around the block keeps its text; only the block goes.
    state.apply([
      {
        range: { from: open, to: start.to },
        text: blankBefore(source, open) ? '' : `\n${indentAt(source, open)}`,
      },
      {
        range: { from: end, to: close + '\\end{textblock*}'.length },
        text: inComment(source, end) ? '\n' : blankAfter(source, range.to),
      },
    ]);
  }
  state.select(ids.map((id) => state.element(id)));
}

/** Whether a paragraph can start here: a blank line, or a command that ends one, stands before. */
function blankBefore(source: string, at: number): boolean {
  if (!startsLine(source, at)) return true;
  const previous = source.slice(0, lineStart(source, at)).trimEnd();
  const line = source.slice(lineStart(source, previous.length), previous.length);
  return (
    /\n[ \t]*\n[ \t]*$/.test(source.slice(0, at)) ||
    /\\(begin|end)\s*\{|\\frametitle|\\framesubtitle|\\trans/.test(line)
  );
}

function blankAfter(source: string, at: number): string {
  return /^[ \t]*\n[ \t]*(\n|\\(begin|end)\b)/.test(source.slice(at, at + 200)) ? '' : '\n';
}

/** Sets options of `\includegraphics`; `undefined` takes one away. */
function withSize(options: string, size: Record<string, string | undefined>): string {
  const kept = splitOptions(options).filter((option) => {
    const key = option.split('=')[0]?.trim() ?? '';
    return !Object.hasOwn(size, key);
  });
  const said = Object.entries(size).flatMap(([key, value]) =>
    value === undefined ? [] : [`${key}=${value}`],
  );
  return [...said, ...kept].join(',');
}

function imageOptions(state: EditState, element: SlideElement, options: string): TextChange[] {
  const { image } = element;
  if (!image) return [];
  if (image.optionsRange) {
    return [
      options === ''
        ? { range: { from: image.optionsRange.from - 1, to: image.optionsRange.to + 1 }, text: '' }
        : { range: image.optionsRange, text: options },
    ];
  }
  const at = state.source.lastIndexOf('{', image.nameRange.from);
  return options === '' ? [] : [insertAt(at, `[${options}]`)];
}

export interface Resize {
  width?: number;
  height?: number;
  /** New position of the top left corner, when a handle on the left or at the top is dragged. */
  x?: number;
  y?: number;
}

/** Sets the size of an element. A height counts for images only: TeX decides that of text. */
export function resizeElement(state: EditState, id: string, size: Resize): void {
  const { width, height } = size;
  for (const value of [width, height]) {
    if (value !== undefined && !(value > 0.05)) refuse('A size has to be more than 0.05 cm.');
  }
  let element = state.element(id);
  const { kind } = element;
  if (height !== undefined && kind !== 'image') {
    refuse('Only an image has a height of its own. Set the width.');
  }
  const own = OWN_WIDTH.has(kind);
  if (size.x !== undefined || size.y !== undefined || (!own && !isPlaced(element))) {
    placed(state, [id]);
    element = state.element(id);
  }
  const { placement } = element;
  if (placement) {
    const box = state.box(id);
    const change: Partial<Spot> = {
      ...(size.x === undefined ? {} : { x: placement.x + size.x - (box?.x ?? placement.x) }),
      ...(size.y === undefined ? {} : { y: placement.y + size.y - (box?.y ?? placement.y) }),
      ...(width === undefined ? {} : { width }),
    };
    if (Object.keys(change).length > 0) write(state, [{ id, spot: change }]);
    element = state.element(id);
  }
  if (kind === 'image' && element.image) {
    const { options } = element.image;
    const follows =
      placement &&
      /^\s*width\s*=\s*\\(text|line|column)width\s*$/.test(
        splitOptions(options).find((option) => /^width\s*=/.test(option)) ?? '',
      );
    const next =
      width !== undefined && height !== undefined
        ? withSize(options, {
            width: cm(width),
            height: cm(height),
            scale: undefined,
            keepaspectratio: undefined,
          })
        : width !== undefined
          ? follows
            ? withSize(options, { height: undefined })
            : withSize(options, {
                width: cm(width),
                height: undefined,
                scale: undefined,
                keepaspectratio: undefined,
              })
          : height !== undefined
            ? withSize(options, {
                width: undefined,
                height: cm(height),
                scale: undefined,
                keepaspectratio: undefined,
              })
            : options;
    if (next !== options) state.apply(imageOptions(state, element, next));
  } else if (own && width !== undefined) {
    const { source } = state;
    const known = boxCommand(source, element.range.from, element.innerRange.from + 1);
    const resized =
      known &&
      /^\\resizebox\*?\s*\{([^{}]*)\}\s*\{([^{}]*)\}/.exec(source.slice(known.from, known.to));
    if (resized && known) {
      const open = resized[0].startsWith('\\resizebox*') ? '\\resizebox*' : '\\resizebox';
      state.apply([
        {
          range: { from: known.from, to: known.from + resized[0].length },
          text: `${open}{${cm(width)}}{!}`,
        },
      ]);
    } else {
      const { from, to } = known ?? element.innerRange;
      state.apply([insertAt(from, `\\resizebox{${cm(width)}}{!}{`), insertAt(to, '}')]);
    }
  }
  state.select([state.element(id)]);
}

export type Order = 'front' | 'back' | 'forward' | 'backward';

/** Changes what is drawn over what, which is the order of the source. */
export function reorderElement(state: EditState, id: string, to: Order): void {
  const element = state.element(id);
  // Placed elements are drawn after all others, so only those of the same sort can change places.
  const list = state.siblings(element).filter((other) => isPlaced(other) === isPlaced(element));
  const index = list.findIndex((other) => other.id === element.id);
  const target = { front: list.length - 1, back: 0, forward: index + 1, backward: index - 1 }[to];
  if (target === undefined) refuse('An element goes to the front, back, forward or backward.');
  const other = list[target];
  if (!other || target === index) {
    state.select([element]);
    return;
  }
  moveSource(state, element, other, target > index ? 'after' : 'before');
  state.select([state.element(id)]);
}

/** Moves the source of an element next to another one. */
function moveSource(
  state: EditState,
  element: SlideElement,
  other: SlideElement,
  side: 'before' | 'after',
): void {
  const { source } = state;
  const { range } = element;
  const text = source.slice(range.from, range.to);
  const texts = !isPlaced(element) && (element.kind === 'text' || other.kind === 'text');
  const gap = texts ? '\n\n' : '\n';
  const at = side === 'after' ? other.range.to : other.range.from;
  const indent = indentAt(source, at);
  const lead = side === 'after' ? `${gap}${indent}` : '';
  const rest = source.slice(at, lineEnd(source, at));
  const behind =
    side === 'before' ? `${gap}${indent}` : /^\s*(%.*)?$/.test(rest) ? '' : `${gap}${indent}`;
  const change = insertAt(at, `${lead}${text}${behind}`);
  const moved: Moved = { range, change, offset: lead.length };
  state.apply([remove(source, range), change], [moved]);
}

export type Edge = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';

function boxesOf(state: EditState, ids: readonly string[]): { id: string; box: Box }[] {
  placed(state, ids);
  return ids.map((id) => {
    const box = state.box(id);
    if (!box) refuse('The slide has to be compiled before its elements can be lined up.');
    return { id, box };
  });
}

/** Lines elements up with each other, or with the page. */
export function alignElements(
  state: EditState,
  ids: readonly string[],
  edge: Edge,
  to: 'selection' | 'slide',
): void {
  const unique = [...new Set(ids)];
  if (unique.length < (to === 'slide' ? 1 : 2)) refuse('Name at least two elements to line up.');
  const list = boxesOf(state, unique);
  const boxes = list.map(({ box }) => box);
  const horizontal = edge === 'left' || edge === 'center' || edge === 'right';
  const start = (box: Box): number => (horizontal ? box.x : box.y);
  const size = (box: Box): number => (horizontal ? box.width : box.height);
  const low = to === 'slide' ? 0 : Math.min(...boxes.map(start));
  const page = horizontal ? state.deck.widthCm : state.deck.heightCm;
  const high = to === 'slide' ? page : Math.max(...boxes.map((box) => start(box) + size(box)));
  const part = { left: 0, top: 0, center: 0.5, middle: 0.5, right: 1, bottom: 1 }[edge];
  if (part === undefined) refuse('An edge is left, center, right, top, middle or bottom.');
  shiftAll(
    state,
    list.map(({ id, box }) => ({
      id,
      by: low + (high - low) * part - (start(box) + size(box) * part),
    })),
    horizontal,
  );
}

/** Leaves the same gap between elements. The outer two stay. */
export function distributeElements(
  state: EditState,
  ids: readonly string[],
  axis: 'horizontal' | 'vertical',
): void {
  const unique = [...new Set(ids)];
  if (unique.length < 3) refuse('Name at least three elements to distribute.');
  if (axis !== 'horizontal' && axis !== 'vertical') refuse('An axis is horizontal or vertical.');
  const across = axis === 'horizontal';
  const start = (box: Box): number => (across ? box.x : box.y);
  const size = (box: Box): number => (across ? box.width : box.height);
  const list = boxesOf(state, unique).sort((a, b) => start(a.box) - start(b.box));
  const first = (list[0] as { box: Box }).box;
  const last = (list.at(-1) as { box: Box }).box;
  const room = start(last) + size(last) - start(first);
  const gap = (room - list.reduce((sum, { box }) => sum + size(box), 0)) / (list.length - 1);
  let at = start(first);
  shiftAll(
    state,
    list.map(({ id, box }) => {
      const by = at - start(box);
      at += size(box) + gap;
      return { id, by };
    }),
    across,
  );
}

function shiftAll(
  state: EditState,
  shifts: readonly { id: string; by: number }[],
  across: boolean,
): void {
  write(
    state,
    shifts.map(({ id, by }) => {
      const { x, y } = state.element(id).placement as Spot;
      return { id, spot: across ? { x: x + by } : { y: y + by } };
    }),
  );
  state.select(shifts.map(({ id }) => state.element(id)));
}
