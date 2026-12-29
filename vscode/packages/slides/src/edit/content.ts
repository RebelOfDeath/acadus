/** Edits of what is on a slide: new elements, their text, their steps and their look. */
import { COMPONENTS } from '../components';
import { environmentEnd, splitOptions, textParts, trimRange } from '../parse';
import { formatSteps, isOverlaySpec } from '../overlays';
import { parseTable } from '../tables';
import { argument, controlEnd, environmentName, groupEnd, skipSpace } from '../tex';
import type { Slide, SlideElement, StepRange, TextChange, TextRange } from '../types';
import {
  checked,
  cm,
  indentAt,
  indented,
  insertAt,
  lineEnd,
  startsLine,
  remove,
  shifted,
} from './lines';
import { blockArguments } from './place';
import { asFrame, bodyEnd, bodyIndent, setSlideOption, setTitle, tail } from './slides';
import { type EditState, refuse } from './state';

// New elements

/** What a new element is made of. Texts are LaTeX. */
export type NewElement =
  | { kind: 'text'; text: string; align?: 'left' | 'center' | 'right' }
  | { kind: 'list'; items: string[]; ordered?: boolean }
  | { kind: 'image'; name: string; width?: number; height?: number }
  | { kind: 'table'; rows: string[][]; header?: boolean; columns?: string }
  | { kind: 'math'; math: string }
  | { kind: 'code'; code: string; language?: string }
  | { kind: 'block'; title: string; text: string; style?: 'block' | 'alertblock' | 'exampleblock' }
  | { kind: 'columns'; columns: string[] }
  | { kind: 'tikz'; source: string }
  /** A ready-made part of a talk, by its id in `COMPONENTS`. */
  | { kind: 'component'; name: string }
  /** Any LaTeX. */
  | { kind: 'source'; source: string };

const paths = (name: string): string => {
  if (name.trim() === '' || /[{}%#\\\n]/.test(name))
    refuse(`${name} cannot be the name of an image.`);
  return name;
};

/** The LaTeX of a new element, without indentation. */
export function elementSource(element: NewElement): string {
  switch (element.kind) {
    case 'text': {
      const text = checked(element.text.trim());
      if (text === '') refuse('The new element has no text.');
      const { align } = element;
      const environment =
        align && { left: 'flushleft', center: 'center', right: 'flushright' }[align];
      return environment
        ? `\\begin{${environment}}\n${indented(text, '  ', true)}\n\\end{${environment}}`
        : text;
    }
    case 'list': {
      if (element.items.length === 0) refuse('A list needs at least one item.');
      const name = element.ordered ? 'enumerate' : 'itemize';
      const items = element.items.map(
        (item) => `  \\item ${indented(guard(checked(item.trim())), '    ')}`,
      );
      return `\\begin{${name}}\n${items.join('\n')}\n\\end{${name}}`;
    }
    case 'image': {
      const size = [
        ...(element.width === undefined ? [] : [`width=${cm(element.width)}`]),
        ...(element.height === undefined ? [] : [`height=${cm(element.height)}`]),
      ];
      return `\\includegraphics${size.length > 0 ? `[${size.join(',')}]` : ''}{${paths(element.name)}}`;
    }
    case 'table': {
      const { rows, header = true } = element;
      const width = Math.max(0, ...rows.map((row) => row.length));
      if (width === 0) refuse('A table needs at least one cell.');
      const columns =
        element.columns === undefined ? 'l'.repeat(width) : checked(element.columns, false);
      const lines = rows.map((row) => {
        const cells = Array.from({ length: width }, (_, i) =>
          checked((row[i] ?? '').trim(), false),
        );
        return `  ${cells.join(' & ')} \\\\`.replace(/ {2,}(?=[&\\])/g, ' ');
      });
      if (header && lines.length > 1) lines.splice(1, 0, '  \\midrule');
      return [
        `\\begin{tabular}{${columns}}`,
        '  \\toprule',
        ...lines,
        '  \\bottomrule',
        '\\end{tabular}',
      ].join('\n');
    }
    case 'math': {
      const math = checked(element.math.trim());
      return /^(\\\[|\$\$|\\begin\s*\{(equation|align|gather|multline|displaymath|flalign|alignat|eqnarray))/.test(
        math,
      )
        ? math
        : `\\[\n  ${indented(math, '  ')}\n\\]`;
    }
    case 'code': {
      const { code, language } = element;
      if (/\\end\s*\{(lstlisting|frame)\}/.test(code))
        refuse('The code cannot hold the end of its own listing.');
      if (language !== undefined && !/^[\w +#.-]+$/.test(language))
        refuse(`${language} is not a language name.`);
      return `\\begin{lstlisting}${language ? `[language=${language}]` : ''}\n${code.replace(/\r\n?/g, '\n').replace(/\n+$/, '')}\n\\end{lstlisting}`;
    }
    case 'block': {
      const style = element.style ?? 'block';
      if (!/^(block|alertblock|exampleblock)$/.test(style)) refuse(`${style} is not a block.`);
      const text = checked(element.text.trim());
      return `\\begin{${style}}{${checked(element.title.trim(), false)}}\n${indented(text, '  ', true)}\n\\end{${style}}`;
    }
    case 'columns': {
      const count = element.columns.length;
      if (count < 1 || count > 6) refuse('A slide has 1 to 6 columns.');
      const width = Math.round((1 / count - 0.02) * 100) / 100;
      return [
        '\\begin{columns}[T]',
        ...element.columns.flatMap((text) => {
          const body = checked(text.trim());
          return [
            `  \\begin{column}{${width}\\textwidth}`,
            ...(body === '' ? [] : [indented(body, '    ', true)]),
            '  \\end{column}',
          ];
        }),
        '\\end{columns}',
      ].join('\n');
    }
    case 'tikz': {
      const text = checked(element.source.trim());
      return /^\\begin\s*\{tikzpicture\}/.test(text)
        ? text
        : `\\begin{tikzpicture}\n${indented(text, '  ', true)}\n\\end{tikzpicture}`;
    }
    case 'component': {
      const component = COMPONENTS.find(({ id }) => id === element.name);
      return component
        ? component.source
        : refuse(`The components are ${COMPONENTS.map(({ id }) => id).join(', ')}.`);
    }
    case 'source': {
      const text = checked(element.source.trim());
      if (text === '') refuse('The new element has no source.');
      return text;
    }
    default:
      return refuse(
        `There is no element of the kind ${String((element as { kind: unknown }).kind)}.`,
      );
  }
}

/** An item whose text starts with a bracket would have it read as its label. */
function guard(text: string): string {
  return /^[[<]/.test(text) ? `{}${text}` : text;
}

const NEEDS_FRAGILE = /\\begin\s*\{(verbatim\*?|Verbatim|lstlisting|minted)\}/;

export interface InsertOptions {
  /** Places it freely. Without it TeX arranges the element after the others. */
  at?: { x: number; y: number; width: number };
  /** Behind this element. */
  after?: SlideElement;
  /** At the end of this column or block. */
  into?: SlideElement;
}

export function insertElement(
  state: EditState,
  slide: Slide,
  element: NewElement,
  options: InsertOptions = {},
): void {
  const { index } = slide;
  let text = elementSource(element);
  if (NEEDS_FRAGILE.test(text) && !slide.fragile) {
    setSlideOption(state, slide, 'fragile', true);
    slide = state.deck.slides[index] as Slide;
    // The insertion place moved with the option.
    if (options.after || options.into)
      refuse('Add code at the end of a slide, or to one that is fragile.');
  }
  slide = asFrame(state, slide);
  const { source } = state;
  const { at, after, into } = options;
  if (at) {
    if (into) refuse('An element inside a column or a block has no position of its own.');
    if (!(at.width > 0.05)) refuse('An element cannot be that narrow.');
    text = `\\begin{textblock*}${blockArguments(at.x, at.y, at.width)}\n${indented(text, '  ', true)}\n\\end{textblock*}`;
  }
  if (into) {
    if (into.kind !== 'column' && into.kind !== 'block')
      refuse('Only columns and blocks hold elements.');
    const last = into.children?.at(-1);
    if (last) return behind(state, last, text);
    const close = source.lastIndexOf('\\end', into.range.to);
    const place = /^\\column(?![A-Za-z])/.test(source.slice(into.range.from, into.range.from + 8))
      ? into.range.to
      : close;
    const indent = `${indentAt(source, into.range.from)}  `;
    const own = startsLine(source, place);
    const lead = own ? '  ' : `\n${indent}`;
    const change = insertAt(
      place,
      `${lead}${indented(text, indent)}\n${indentAt(source, into.range.from)}`,
    );
    state.apply([change]);
    state.selectAt(selectable(state, change.range.from + lead.length));
    return;
  }
  if (after) return behind(state, after, text);
  const last = slide.elements.at(-1);
  if (last && !at) {
    // Flow content goes before a note or a command that ends the frame.
    return behind(state, last, text);
  }
  const place = bodyEnd(state, slide);
  const indent = bodyIndent(state, slide);
  const lead = `\n${last?.kind === 'text' && !last.placement ? '\n' : ''}${indent}`;
  state.apply([insertAt(place, `${lead}${indented(text, indent)}${tail(state, slide, place)}`)]);
  state.selectAt(selectable(state, place + lead.length));
}

/** The offset of the element itself, inside a new block. */
function selectable(state: EditState, at: number): number {
  const slide = state.deck.slides.find((s) => s.range.from <= at && at < s.range.to);
  return slide?.elements.find((element) => element.range.from === at)?.innerRange.from ?? at;
}

function behind(state: EditState, other: SlideElement, text: string): void {
  const { source } = state;
  const at = other.range.to;
  const indent = indentAt(source, startsLine(source, other.range.from) ? other.range.from : at);
  const isText = !/^\\(begin|\[|includegraphics)/.test(text);
  const flows = other.kind === 'text' && !other.placement;
  const lead = `${flows || isText ? '\n\n' : '\n'}${indent}`;
  const end = lineEnd(source, at);
  const rest = source.slice(at, end);
  const comment = /^\s*%/.test(rest);
  const place = comment ? end : at;
  const gap =
    rest.trim() === '' || comment
      ? isText && /^\s*\n[ \t]*[^\s\\]/.test(source.slice(place, place + 200))
        ? '\n'
        : ''
      : `\n${indent}`;
  state.apply([insertAt(place, `${lead}${indented(text, indent)}${gap}`)]);
  state.selectAt(selectable(state, place + lead.length));
}

export function deleteElements(state: EditState, ids: readonly string[]): void {
  if (ids.length === 0) refuse('Name the elements to delete.');
  for (const id of new Set(ids)) {
    const path = id.split('/')[1];
    if (path === 'title' || path === 'subtitle') {
      setTitle(state, state.slide(Number(id.split('/')[0])), path, null);
      continue;
    }
    if (ids.some((other) => id !== other && id.startsWith(`${other}.`))) continue;
    const element = state.element(id);
    const parent = state.parentOf(element);
    const only =
      element.kind === 'column' && parent?.kind === 'columns' && parent.children?.length === 1;
    state.apply([remove(state.source, (only && parent ? parent : element).range)]);
  }
}

export function duplicateElements(state: EditState, ids: readonly string[]): void {
  if (ids.length === 0) refuse('Name the elements to duplicate.');
  const made: { at: number }[] = [];
  for (const id of new Set(ids)) {
    const element = state.element(id);
    const { placement, range } = element;
    let text = state.source.slice(range.from, range.to);
    if (placement) {
      const { x, y, width, argsRange } = placement;
      const from = argsRange.from - range.from;
      text = `${text.slice(0, from)}${blockArguments(x + 0.5, y + 0.5, width)}${text.slice(argsRange.to - range.from)}`;
    }
    text = shifted(text, indentAt(state.source, range.from), '');
    behind(state, element, text.replace(/\\label\s*\{[^{}]*\}/g, ''));
    made.push(...state.takeSelected().map((at) => state.pin(at)));
  }
  state.selectOffsets(made.map(({ at }) => at));
}

// Text

/** The texts of an element that have a style and can be replaced: items, paragraphs, cells. */
export function textRanges(state: EditState, element: SlideElement): TextRange[] {
  if (element.items) return element.items.map((item) => item.textRange);
  if (element.kind === 'text') return textParts(state.source, element);
  if (element.kind === 'table') return cellRanges(state, element);
  if (element.block) return [element.block.titleRange];
  return [];
}

function cellRanges(state: EditState, element: SlideElement): TextRange[] {
  const table = parseTable(state.source, element.innerRange);
  if (!table) return refuse('This table cannot be read cell by cell. Change its source.');
  return table.rows.flatMap((row) => row.cells.map((cell) => cell.range));
}

/** Where a text can be replaced: without the environment that aligns it. */
function wholeText(source: string, element: SlideElement): TextRange {
  const { from, to } = element.innerRange;
  const open = /^\\begin\s*\{(center|flushleft|flushright)\}/.exec(source.slice(from, from + 40));
  if (!open) return { from, to };
  const end = environmentEnd(source, open[1] as string, from + open[0].length, to);
  return trimRange(source, from + open[0].length, end?.from ?? to);
}

/** Writes the text of an element, or of one of its items, paragraphs or cells. */
export function setText(
  state: EditState,
  element: SlideElement,
  text: string,
  part?: number,
): void {
  const { source } = state;
  const at = element.innerRange.from;
  if (part === undefined) {
    if (element.kind === 'text') {
      const value = checked(text.trim());
      if (value === '') refuse('An element without text cannot be seen. Delete it.');
      const range = wholeText(source, element);
      state.apply([{ range, text: indented(value, indentAt(source, range.from)) }]);
    } else if (element.block) {
      setBlock(state, element, { title: text });
    } else {
      refuse(
        element.items
          ? 'Name the item whose text to set.'
          : element.kind === 'table'
            ? 'Name the cell whose text to set.'
            : `A ${element.kind} element has no text. Set its source.`,
      );
    }
    state.selectAt(at);
    return;
  }
  const ranges = textRanges(state, element);
  const range = ranges[part];
  if (!range)
    refuse(
      ranges.length === 0
        ? 'This element has no parts with text.'
        : `The parts go from 0 to ${ranges.length - 1}.`,
    );
  let value = checked(text.trim(), element.kind !== 'table');
  if (element.items) value = guard(value);
  const lead =
    range.from === range.to && /[A-Za-z]/.test(source[range.from - 1] ?? '') && value !== ''
      ? ' '
      : '';
  state.apply([
    {
      range,
      text: lead + indented(value, indentAt(source, range.from) + (element.items ? '  ' : '')),
    },
  ]);
  state.selectAt(at);
}

/** Replaces the source of an element. What places and animates it stays. */
export function setSource(state: EditState, element: SlideElement, text: string): void {
  const value = checked(text.trim());
  if (value === '') refuse('An element without source is gone. Delete it.');
  const { from, to } = element.innerRange;
  const before = state.source.slice(from, to);
  state.replaced.push({ before, after: value });
  // Source that was one line long gets the indentation of its place. Longer source comes with its own.
  const placed = before.includes('\n') ? value : indented(value, indentAt(state.source, from));
  state.apply([{ range: element.innerRange, text: placed }]);
  state.selectAt(from);
}

export function setBlock(
  state: EditState,
  element: SlideElement,
  change: { title?: string; style?: string },
): void {
  const { source } = state;
  const { block, innerRange } = element;
  if (!block) refuse('This element is not a block.');
  const changes: TextChange[] = [];
  const braces = /^(block|alertblock|exampleblock)$/;
  let title = change.title === undefined ? undefined : checked(change.title.trim(), false);
  if (change.style !== undefined && change.style !== block.style) {
    if (!/^[A-Za-z]+\*?$/.test(change.style)) refuse(`${change.style} is not a block.`);
    const from = source.indexOf('{', innerRange.from) + 1;
    const end = source.lastIndexOf('{', innerRange.to - 1) + 1;
    changes.push(
      { range: { from, to: from + block.style.length }, text: change.style },
      { range: { from: end, to: end + block.style.length }, text: change.style },
    );
    // The title is in braces or in brackets, by the kind of the block.
    if (braces.test(change.style) !== braces.test(block.style)) title ??= block.title;
  }
  if (title !== undefined) {
    const style = change.style ?? block.style;
    const { from, to } = block.titleRange;
    const written = braces.test(style)
      ? `{${title}}`
      : title === ''
        ? ''
        : /[\]]/.test(title)
          ? `[{${title}}]`
          : `[${title}]`;
    const wide = /[{[]/.test(source[from - 1] ?? '') && /[}\]]/.test(source[to] ?? '');
    changes.push({ range: wide ? { from: from - 1, to: to + 1 } : { from, to }, text: written });
  }
  state.apply(changes);
  state.selectAt(innerRange.from);
}

export function setImage(
  state: EditState,
  element: SlideElement,
  change: { name?: string; options?: string },
): void {
  const { image } = element;
  if (!image) refuse('This element is not an image.');
  const changes: TextChange[] = [];
  if (change.name !== undefined) changes.push({ range: image.nameRange, text: paths(change.name) });
  if (change.options !== undefined) {
    const options = splitOptions(checked(change.options, false)).join(',');
    if (/\]/.test(options.replace(/\{[^{}]*\}/g, ''))) refuse('The options cannot hold a bracket.');
    const { optionsRange } = image;
    if (optionsRange) {
      changes.push(
        options === ''
          ? { range: { from: optionsRange.from - 1, to: optionsRange.to + 1 }, text: '' }
          : { range: optionsRange, text: options },
      );
    } else if (options !== '') {
      changes.push(insertAt(state.source.lastIndexOf('{', image.nameRange.from), `[${options}]`));
    }
  }
  state.apply(changes);
  state.selectAt(element.innerRange.from);
}

export function setColumnWidth(state: EditState, element: SlideElement, width: string): void {
  if (element.columnWidth === undefined) refuse('This element is not a column.');
  if (!/^\s*[\d.]*\s*(\\(text|line|paper|column)width|cm|mm|pt|in|em)\s*$/.test(width)) {
    refuse(`${width} is not a width. Write for example 0.5\\textwidth or 4cm.`);
  }
  const { source } = state;
  let from = source.indexOf(element.columnWidth, element.range.from);
  if (element.columnWidth === '' || from < 0)
    from = refuse('The width of this column cannot be read.');
  state.apply([{ range: { from, to: from + element.columnWidth.length }, text: width.trim() }]);
}

const VALUE_ID = /^[\w.:/+-]+$/;

/** Inserts `\acadusvalue{id}` into a text, at an offset within it or at its end. */
export function insertValue(
  state: EditState,
  element: SlideElement,
  id: string,
  part?: number,
  at?: number,
): void {
  if (!VALUE_ID.test(id)) refuse(`${id} is not the id of a value.`);
  const { source } = state;
  const ranges = textRanges(state, element);
  const range =
    part === undefined
      ? element.kind === 'text'
        ? wholeText(source, element)
        : ranges[0]
      : ranges[part];
  if (!range) refuse('There is no text here that could show the value.');
  if (part === undefined && ranges.length > 1 && element.kind !== 'text')
    refuse('Name the item or cell that gets the value.');
  const length = range.to - range.from;
  const offset = range.from + (at ?? length);
  if (!Number.isInteger(offset) || offset < range.from || offset > range.to)
    refuse(`The text is ${length} characters long.`);
  insertValueAt(state, offset, id);
  state.selectAt(element.innerRange.from);
}

export function insertValueAt(state: EditState, offset: number, id: string): void {
  if (!VALUE_ID.test(id)) refuse(`${id} is not the id of a value.`);
  const { source } = state;
  let before = '';
  for (let i = offset - 1; i >= 0 && /[A-Za-z]/.test(source[i] ?? ''); i--) {
    if (source[i - 1] === '\\' && source[i - 2] !== '\\')
      refuse('A value cannot stand inside a command.');
  }
  if (source[offset - 1] === '\\') refuse('A value cannot stand inside a command.');
  if (/[A-Za-z]/.test(source[offset - 1] ?? '') && source.startsWith('\\item', offset - 5))
    before = ' ';
  state.apply([insertAt(offset, `${before}\\acadusvalue{${id}}`)]);
}

// Steps

/** An overlay specification from step ranges, or as it is written. Empty for always. */
function specOf(steps: readonly StepRange[] | string): string {
  if (typeof steps === 'string') {
    const text = steps.trim().replace(/^<|>$/g, '');
    if (text !== '' && !isOverlaySpec(text))
      refuse(`${steps} is not an overlay specification. Write for example 2- or 1,3-4.`);
    return text;
  }
  for (const { from, to } of steps) {
    if (
      !Number.isInteger(from) ||
      from < 1 ||
      (to !== undefined && (!Number.isInteger(to) || to < from))
    ) {
      refuse('Steps are whole numbers from 1, and a range ends where it starts or later.');
    }
  }
  return formatSteps(steps);
}

export function setItemSteps(
  state: EditState,
  element: SlideElement,
  index: number,
  steps: readonly StepRange[] | string,
): void {
  const spec = specOf(steps);
  const item = element.items?.[index] ?? refuse(noItem(element, index));
  const { source } = state;
  const start = element.innerRange.from;
  let at = item.range.from + '\\item'.length;
  let written = argument(source, at, '<', item.range.to);
  if (!written) {
    const label = argument(source, at, '[', item.range.to);
    if (label) {
      at = label.to;
      written = argument(source, at, '<', item.range.to);
    }
  }
  if (written && isOverlaySpec(written.text)) {
    state.apply([{ range: written, text: spec === '' ? '' : `<${spec}>` }]);
  } else if (spec !== '') {
    state.apply([insertAt(at, `<${spec}>${/[A-Za-z]/.test(source[at] ?? '') ? ' ' : ''}`)]);
  }
  if (spec === '') {
    // The list may give each item its own step.
    const now = findAt(state, start)?.items?.[index];
    if (now && now.steps.length > 0) {
      const place = now.range.from + '\\item'.length;
      if (state.source[place] !== '<') state.apply([insertAt(place, '<1->')]);
    }
  }
  state.selectAt(start);
}

function findAt(state: EditState, at: number): SlideElement | undefined {
  state.selectAt(at);
  return state.selection()[0];
}

/** Shows an element on some steps only. An empty list shows it always. */
export function setSteps(
  state: EditState,
  element: SlideElement,
  steps: readonly StepRange[] | string,
): void {
  const spec = specOf(steps);
  const { source } = state;
  const { range, innerRange, overlay, kind } = element;
  if (kind === 'column' && element.columnWidth !== undefined)
    refuse('Set the steps of what is in the column.');
  state.select([element]);
  if (overlay !== undefined) {
    const from = source.indexOf(`<${overlay}>`, range.from);
    if (from < 0) refuse('The steps of this element cannot be read.');
    const to = from + overlay.length + 2;
    const command = /\\(only|uncover|visible|onslide)[*+]?\s*$/.exec(
      source.slice(range.from, from),
    );
    const environment = /\\begin\s*\{(uncoverenv|onlyenv|visibleenv|actionenv)\}\s*$/.exec(
      source.slice(range.from, from),
    );
    if (spec !== '' || (!command && !environment)) {
      state.apply([{ range: { from, to }, text: spec === '' ? '' : `<${spec}>` }]);
    } else if (command) {
      const open = skipSpace(source, to, true);
      const end = groupEnd(source, open) ?? refuse('The steps of this element cannot be read.');
      const inner = trimRange(source, open + 1, end - 1);
      // `{%` at the end of a line is only there for the group.
      const comment = /^%[^\n]*\n\s*/.exec(source.slice(inner.from, inner.to));
      state.apply([
        {
          range: { from: range.from + command.index, to: inner.from + (comment?.[0].length ?? 0) },
          text: '',
        },
        { range: { from: inner.to, to: end }, text: '' },
      ]);
    } else if (environment) {
      const name = environment[1] as string;
      const end =
        environmentEnd(source, name, to, range.to) ??
        refuse('The steps of this element cannot be read.');
      const inner = trimRange(source, to, end.from);
      state.apply([
        { range: { from: range.from + environment.index, to: inner.from }, text: '' },
        { range: { from: inner.to, to: end.to }, text: '' },
      ]);
    }
    return;
  }
  if (spec === '') return;
  if (kind === 'block') {
    const name = environmentName(source, innerRange.from + '\\begin'.length);
    state.apply([insertAt(name?.to ?? innerRange.from, `<${spec}>`)]);
    return;
  }
  const text = source.slice(innerRange.from, innerRange.to);
  const inline =
    kind === 'image' ||
    (kind === 'text' && !/\n[ \t]*\n|\\begin|\\verb|\\par(?![A-Za-z])/.test(text));
  if (inline) {
    const comment = /(^|[^\\])%[^\n]*$/.test(text);
    state.apply([
      insertAt(innerRange.from, `\\uncover<${spec}>{`),
      insertAt(innerRange.to, comment ? '\n}' : '}'),
    ]);
  } else {
    const indent = indentAt(source, innerRange.from);
    const own = startsLine(source, innerRange.from);
    const rest = source.slice(innerRange.to, lineEnd(source, innerRange.to));
    state.apply([
      insertAt(
        innerRange.from,
        `${own ? '' : `\n${indent}`}\\begin{uncoverenv}<${spec}>\n${indent}`,
      ),
      insertAt(
        innerRange.to,
        `\n${indent}\\end{uncoverenv}${/^\s*(%.*)?$/.test(rest) ? '' : `\n${indent}`}`,
      ),
    ]);
  }
}

/** Shows the items of a list one after the other, or all at once. */
export function setOneByOne(state: EditState, element: SlideElement, on: boolean): void {
  if (!element.items) refuse('This element is not a list.');
  const { source } = state;
  const at =
    environmentName(source, element.innerRange.from + '\\begin'.length)?.to ??
    refuse('This list cannot be read.');
  const option = argument(source, at, '[', element.innerRange.to);
  const known = option && /^\s*<.*>\s*$/s.test(option.text) ? option : undefined;
  if (on && !known) state.apply([insertAt(at, '[<+->]')]);
  else if (!on && known) state.apply([{ range: known, text: '' }]);
  state.selectAt(element.innerRange.from);
}

export function noItem(element: SlideElement, index: number): string {
  return element.items
    ? `There is no item ${index}. Items go from 0 to ${element.items.length - 1}.`
    : 'This element is not a list.';
}

// Look

export const FONT_SIZES = [
  'tiny',
  'scriptsize',
  'footnotesize',
  'small',
  'normalsize',
  'large',
  'Large',
  'LARGE',
  'huge',
  'Huge',
] as const;

/** `null` takes a color or a size away. */
export interface TextFormat {
  bold?: boolean;
  italic?: boolean;
  /** A color name or mixture, or `#rrggbb`. */
  color?: string | null;
  size?: (typeof FONT_SIZES)[number] | null;
}

interface Peeled {
  bold: boolean;
  italic: boolean;
  color?: string;
  size?: string;
  text: string;
}

const SIZE = new RegExp(`^\\\\(${FONT_SIZES.join('|')})(?![A-Za-z])\\s*`);

/** Takes off the commands that format all of a text. */
function peel(text: string): Peeled {
  const out: Peeled = { bold: false, italic: false, text };
  for (;;) {
    const { text: now } = out;
    if (now.startsWith('{') && groupEnd(now, 0) === now.length) {
      const inside = now.slice(1, -1);
      const size = SIZE.exec(inside);
      if (!size || out.size) return out;
      out.size = size[1];
      out.text = inside
        .slice(size[0].length)
        .replace(/\s*\\par\s*$/, '')
        .trim();
      continue;
    }
    const command = /^\\(textbf|textit|emph|textcolor)(?![A-Za-z])/.exec(now);
    if (!command) return out;
    const name = command[1] as string;
    let at = command[0].length;
    let color: string | undefined;
    if (name === 'textcolor') {
      const model = argument(now, at, '[');
      const value = argument(now, model?.to ?? at, '{');
      if (!value) return out;
      color = `${model ? `[${model.text}]` : ''}{${value.text}}`;
      at = value.to;
    }
    const group = argument(now, at, '{');
    if (!group || group.to !== now.length) return out;
    if (name === 'textbf') out.bold = true;
    else if (color === undefined) out.italic = true;
    else out.color ??= color;
    out.text = group.text;
  }
}

function colorArgument(color: string): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (hex) return `[HTML]{${(hex[1] as string).toUpperCase()}}`;
  if (!/^[A-Za-z][\w!.:-]*$/.test(color.trim()))
    refuse(`${color} is not a color. Write a name, a mixture such as blue!50, or #rrggbb.`);
  return `{${color.trim()}}`;
}

/** The text with other formatting around all of it. */
export function formatted(text: string, format: TextFormat, paragraph: boolean): string {
  const now = peel(text);
  if (now.text.trim() === '') return text;
  if (format.bold !== undefined) now.bold = format.bold;
  if (format.italic !== undefined) now.italic = format.italic;
  if (format.color === null) delete now.color;
  else if (format.color !== undefined) now.color = colorArgument(format.color);
  if (format.size === null) delete now.size;
  else if (format.size !== undefined) {
    if (!FONT_SIZES.includes(format.size)) refuse(`The sizes are ${FONT_SIZES.join(', ')}.`);
    now.size = format.size;
  }
  let out = now.text;
  if (now.italic) out = `\\textit{${out}}`;
  if (now.bold) out = `\\textbf{${out}}`;
  if (now.color !== undefined) out = `\\textcolor${now.color}{${out}}`;
  // The lines of a paragraph get the distance of the size only when the paragraph ends inside the group.
  if (now.size !== undefined) out = `{\\${now.size} ${out}${paragraph ? '\\par' : ''}}`;
  return out;
}

function formatChange(
  source: string,
  range: TextRange,
  format: TextFormat,
  paragraph: boolean,
): TextChange {
  const text = source.slice(range.from, range.to);
  if (/\n[ \t]*\n|\\begin\s*\{|\\item(?![A-Za-z])|\\verb/.test(text)) {
    refuse('This text has lists, blank lines or code in it. Format its parts one by one.');
  }
  return { range, text: formatted(text, format, paragraph) };
}

/** Formats a whole text, all items of a list, the title of a block, or one part of an element. */
export function formatElement(
  state: EditState,
  element: SlideElement,
  format: TextFormat,
  part?: number,
): void {
  const ranges = textRanges(state, element);
  if (ranges.length === 0) refuse(`A ${element.kind} element has no text that can be formatted.`);
  if (part !== undefined && !ranges[part]) refuse(`The parts go from 0 to ${ranges.length - 1}.`);
  const chosen = part === undefined ? ranges : [ranges[part] as TextRange];
  const { source } = state;
  state.apply(
    chosen
      .filter((range) => range.to > range.from)
      .map((range) => formatChange(source, range, format, element.kind === 'text')),
  );
  state.selectAt(element.innerRange.from);
}

export function formatRange(state: EditState, range: TextRange, format: TextFormat): void {
  const text = state.source.slice(range.from, range.to);
  if (range.to <= range.from) refuse('Name a range of text to format.');
  let command = state.source.lastIndexOf('\\', range.from);
  if (command >= 0 && command < range.from && controlEnd(state.source, command) > range.from) {
    refuse('The range starts inside a command.');
  }
  command = state.source.lastIndexOf('\\', range.to - 1);
  if (command >= range.from && controlEnd(state.source, command) > range.to)
    refuse('The range ends inside a command.');
  if (checked(text) !== text) refuse('The range ends inside a comment.');
  state.apply([formatChange(state.source, range, format, false)]);
}
