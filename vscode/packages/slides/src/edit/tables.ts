/** Edits of the rows and columns of a table. What they do not concern stays as the author wrote it. */
import { flattenElements } from '../parse';
import { parseTable, type Table, type TableCell, type TableRow } from '../tables';
import { argument, commentEnd, groupEnd } from '../tex';
import type { SlideElement, TextChange, TextRange } from '../types';
import {
  aboveComments,
  checked,
  endsLine,
  inComment,
  indentAt,
  insertAt,
  lineEnd,
  lineStart,
  startsLine,
} from './lines';
import { type EditState, refuse } from './state';

export type ColumnAlign = 'left' | 'center' | 'right';

const LETTERS: Readonly<Record<ColumnAlign, string>> = { left: 'l', center: 'c', right: 'r' };
const SIDES: Readonly<Record<ColumnAlign, string>> = {
  left: '\\raggedright',
  center: '\\centering',
  right: '\\raggedleft',
};

/** Rules that belong to the rows beside them. Other commands stay when a row goes. */
const RULE =
  /^([a-z]*hline|toprule|midrule|bottomrule|specialrule|Xhline|cline|cmidrule|addlinespace)$/;
const PART_RULE = /^(cline|cmidrule)$/;

function tableOf(state: EditState, element: SlideElement): Table {
  if (element.kind !== 'table') refuse(`A ${element.kind} element has no rows and columns.`);
  const table = parseTable(state.source, element.innerRange);
  if (!table || table.rows.length === 0) {
    return refuse('This table cannot be read cell by cell. Change its source.');
  }
  return table;
}

const widthOf = (row: TableRow): number => row.cells.reduce((sum, cell) => sum + cell.span, 0);

function place(value: number, count: number, name: string): number {
  if (!Number.isInteger(value) || value < 0 || value >= count) {
    refuse(`There is no ${name} ${value}. They go from 0 to ${count - 1}.`);
  }
  return value;
}

/** Where new rows and columns can go: up to one behind the last. */
function gap(value: number | undefined, count: number, name: string): number {
  if (value === undefined) return count;
  if (!Number.isInteger(value) || value < 0 || value > count) {
    refuse(`A new ${name} can get a number from 0 to ${count}.`);
  }
  return value;
}

/** The text of new cells. One that has a separator in it would become several. */
function newCells(cells: readonly string[] | undefined, count: number, name: string): string[] {
  const given: unknown = cells ?? [];
  if (!Array.isArray(given) || given.some((cell) => typeof cell !== 'string')) {
    refuse('The cells are a list of texts.');
  }
  const texts = (given as string[]).map((cell) => {
    const text = checked(cell.trim(), false);
    const alone = `\\begin{tabular}{ll}${text}\n\\end{tabular}`;
    const read = parseTable(alone, { from: 0, to: alone.length });
    const rows = read?.rows ?? [];
    const commands = [...(rows[0]?.commands ?? []), ...(read?.commandsBelow ?? [])];
    if (rows.length > 1 || (rows[0]?.cells.length ?? 1) > 1 || commands.length > 0) {
      refuse(`The text of a cell cannot hold &, \\\\ or a line: ${cell.trim()}`);
    }
    if (rows[0] && ((rows[0].cells[0]?.span ?? 1) > 1 || (rows[0].cells[0]?.rows ?? 1) > 1)) {
      refuse('A new cell cannot cover several rows or columns.');
    }
    return text;
  });
  if (texts.length > count) refuse(`The table has ${count} ${name}, not ${texts.length}.`);
  return [...texts, ...Array.from({ length: count - texts.length }, () => '')];
}

/** Behind `\\` and some rules, a bracket or a star would be read as an argument. */
const guarded = (text: string): string => (/^[[*]/.test(text) ? `{}${text}` : text);

/** A range without the space at its ends. */
function trimmed(source: string, { from, to }: TextRange): TextRange {
  while (from < to && /\s/.test(source.charAt(from))) from++;
  while (to > from && /\s/.test(source.charAt(to - 1)) && source[to - 2] !== '\\') to--;
  return { from, to };
}

/** The end of the text before `to`, without comments and space behind it. */
function codeEnd(source: string, from: number, to: number): number {
  let end = from;
  for (let at = from; at < to;) {
    const char = source.charAt(at);
    if (char === '%') at = commentEnd(source, at);
    else if (char === '\\') end = at = Math.min(to, at + 2);
    else {
      at++;
      if (!/\s/.test(char)) end = at;
    }
  }
  return end;
}

/** Takes ranges away, with the lines that hold nothing else. */
function cut(source: string, ranges: readonly TextRange[]): TextChange[] {
  const merged: TextRange[] = [];
  for (const range of [...ranges].sort((a, b) => a.from - b.from)) {
    const last = merged.at(-1);
    if (last && source.slice(last.to, range.from).trim() === '') {
      last.to = Math.max(last.to, range.to);
    } else merged.push({ ...range });
  }
  return merged.map(({ from, to }) => {
    if (startsLine(source, from) && endsLine(source, to)) {
      from = lineStart(source, from);
      to = Math.min(source.length, lineEnd(source, to) + 1);
    } else if (startsLine(source, from)) while (/[ \t]/.test(source.charAt(to))) to++;
    else while (/[ \t]/.test(source.charAt(from - 1))) from--;
    return { range: { from, to }, text: '' };
  });
}

/** Applies the changes, and refuses them when the table does not become the one that was asked for. */
function finish(
  state: EditState,
  element: SlideElement,
  changes: readonly TextChange[],
  rows: number,
  columns: number,
): void {
  const at = element.innerRange.from;
  state.apply(changes);
  state.selectAt(at);
  // The table starts where it did, since all changes are inside it.
  const now = flattenElements(state.deck.slides.flatMap((slide) => slide.elements)).find(
    ({ kind, innerRange }) => kind === 'table' && innerRange.from === at,
  );
  const table = now && parseTable(state.source, now.innerRange);
  if (table?.rows.length !== rows || table.align.length !== columns) {
    refuse('This table is written in a way that this edit cannot follow. Change its source.');
  }
}

// Rows

/** The rows that a `\multirow` covers. */
interface Group {
  from: number;
  to: number;
}

function groups(source: string, table: Table): Group[] {
  const found: Group[] = [];
  table.rows.forEach((row, index) => {
    for (const cell of row.cells) {
      const text = source.slice(cell.outer.from, cell.range.from);
      const count = /\\multirow\s*(?:\[[^\]]*\]\s*)?\{\s*([^{}]*?)\s*\}/.exec(text)?.[1];
      if (count === undefined) continue;
      if (!/^-?\d+$/.test(count))
        refuse('A merged cell of this table covers an unknown number of rows.');
      const rows = Number(count);
      if (Math.abs(rows) > 1) {
        found.push(
          rows < 0 ? { from: index + rows + 1, to: index } : { from: index, to: index + rows - 1 },
        );
      }
    }
  });
  return found;
}

const MERGED = 'A merged cell covers several rows there. Change the source of the table.';

/** The comment behind a row on its line. */
function tailOf(source: string, row: TableRow): TextRange {
  const at = row.end > row.range.to ? row.end : codeEnd(source, row.range.from, row.range.to);
  const comment = /^[ \t]*%[^\n]*/.exec(source.slice(at, lineEnd(source, at)));
  return { from: at, to: at + (comment?.[0].length ?? 0) };
}

/** The text of a row, a cell or a comment, ready for something behind it. */
function textOf(source: string, range: TextRange): string {
  const text = source.slice(range.from, range.to);
  return inComment(source, range.to) && text !== ''
    ? `${text}\n${indentAt(source, range.from)}`
    : text;
}

const hasLine = (row: { commands: TableRow['commands'] }): boolean =>
  row.commands.some(({ name }) => /hline$/.test(name));

export function insertRow(
  state: EditState,
  element: SlideElement,
  options: { row?: number; cells?: readonly string[] },
): void {
  const { source } = state;
  const table = tableOf(state, element);
  const { rows } = table;
  const count = Math.max(1, table.align.length);
  const index = gap(options.row, rows.length, 'row');
  if (groups(source, table).some(({ from, to }) => from < index && index <= to)) refuse(MERGED);
  const cells = newCells(options.cells, count, 'columns');
  const text = `${guarded(cells.join(' & ')).replace(/^ +| +$/g, '')} \\\\`;
  // A table with a line around every row gets another line.
  const ruled = hasLine({ commands: table.commandsBelow }) && rows.every(hasLine);
  const first = rows[0] as TableRow;
  const lines = source.slice(table.columnsRange.to, rows.at(-1)?.end).includes('\n');
  const changes: TextChange[] = [];
  const next = rows[index];
  if (next) {
    const at = aboveComments(source, next.range.from);
    const space = lines ? `\n${indentAt(source, at)}` : ' ';
    changes.push(insertAt(at, `${text}${ruled ? ' \\hline' : ''}${space}`));
  } else {
    const last = rows.at(-1) as TableRow;
    const space = lines
      ? `\n${indentAt(source, startsLine(source, last.range.from) ? last.range.from : first.range.from)}`
      : ' ';
    const closed = last.end > last.range.to;
    const code = closed ? last.end : codeEnd(source, last.range.from, last.range.to);
    const tail = tailOf(source, last);
    const line = ruled ? ' \\hline' : '';
    const behind = `${tail.to > tail.from && !lines ? '\n' : space}${text}`;
    if (tail.to === code) changes.push(insertAt(code, `${closed ? '' : ' \\\\'}${line}${behind}`));
    else {
      if (!closed || ruled) changes.push(insertAt(code, `${closed ? '' : ' \\\\'}${line}`));
      changes.push(insertAt(tail.to, behind));
    }
  }
  finish(state, element, changes, rows.length + 1, table.align.length);
}

export function deleteRow(state: EditState, element: SlideElement, index: number): void {
  const { source } = state;
  const table = tableOf(state, element);
  const { rows } = table;
  const row = rows[place(index, rows.length, 'row')] as TableRow;
  if (rows.length === 1) refuse('This is the last row. Delete the table to take it away.');
  if (groups(source, table).some(({ from, to }) => from <= index && index <= to)) refuse(MERGED);
  const ranges: TextRange[] = [
    { from: row.range.from, to: Math.max(row.end, tailOf(source, row).to) },
  ];
  // Two rules that meet when the row is gone would be drawn twice.
  const above = row.commands.filter(({ name }) => RULE.test(name));
  const below = (rows[index + 1]?.commands ?? table.commandsBelow).filter(({ name }) =>
    RULE.test(name),
  );
  if (above.length > 0 && below.length > 0) {
    const same = above.at(-1)?.name === below[0]?.name;
    const dropped = same || index < rows.length - 1 ? below : above;
    ranges.push(...dropped.map(({ range }) => range));
  }
  finish(state, element, cut(source, ranges), rows.length - 1, table.align.length);
}

/** The new order of a list whose entry `from` moves to `to`: which old entry stands at each place. */
function reordered(count: number, from: number, to: number): number[] {
  const order = Array.from({ length: count }, (_, i) => i);
  order.splice(to, 0, ...order.splice(from, 1));
  return order;
}

export function moveRow(state: EditState, element: SlideElement, index: number, to: number): void {
  const { source } = state;
  const table = tableOf(state, element);
  const { rows } = table;
  place(index, rows.length, 'row');
  place(to, rows.length, 'row');
  if (index === to) return state.selectAt(element.innerRange.from);
  const [low, high] = [Math.min(index, to), Math.max(index, to)];
  const boundary = to > index ? to + 1 : to;
  const ruled = rows.slice(low + 1, high + 1).some(({ commands }) => commands.length > 0);
  for (const group of groups(source, table)) {
    const inside = group.from <= index && index <= group.to;
    const split = group.from < boundary && boundary <= group.to;
    const passed = group.to >= low && group.from <= high;
    if (inside || split || (passed && ruled)) refuse(MERGED);
  }
  const affected = rows.slice(low, high + 1);
  const slots = affected.map((row) => {
    const tail = tailOf(source, row);
    const end = row.end > row.range.to ? row.range.to : tail.from;
    return { ...trimmed(source, { from: aboveComments(source, row.range.from), to: end }), tail };
  });
  const tails = slots.some(({ tail }) => tail.to > tail.from);
  if (tails && slots.some(({ tail }) => tail.to === tail.from && !endsLine(source, tail.to))) {
    refuse('A comment behind a row has no place at the end of another line. Change the source.');
  }
  const order = reordered(rows.length, index, to).slice(low, high + 1);
  const changes = slots.flatMap((slot, i): TextChange[] => {
    const from = slots[(order[i] as number) - low] as (typeof slots)[number];
    if (from === slot) return [];
    return [
      { range: { from: slot.from, to: slot.to }, text: guarded(textOf(source, from)) },
      { range: slot.tail, text: source.slice(from.tail.from, from.tail.to) },
    ];
  });
  finish(state, element, joined(changes), rows.length, table.align.length);
}

/** One change for two that touch, such as a row without `\\` and its comment. */
function joined(changes: readonly TextChange[]): TextChange[] {
  const out: TextChange[] = [];
  for (const change of changes) {
    const last = out.at(-1);
    if (last && last.range.to === change.range.from) {
      last.range = { from: last.range.from, to: change.range.to };
      last.text += change.text;
    } else out.push({ range: change.range, text: change.text });
  }
  return out;
}

// Columns

interface Column {
  /** With `>{...}` and `<{...}`. */
  from: number;
  to: number;
  /** Where its letter is. */
  letter: number;
  /** Behind the letter and its arguments. */
  kindTo: number;
  /** More than one for `*{3}{r}`. */
  count: number;
}

const UNKNOWN =
  'The columns of this table are written in a way that cannot be edited. Change its source.';

/** The columns of a specification. What stands between them are lines and `@{...}`. */
function readColumns(spec: string): Column[] {
  const columns: Column[] = [];
  let start = -1;
  const group = (at: number): number => {
    while (/\s/.test(spec.charAt(at))) at++;
    return (spec[at] === '{' ? groupEnd(spec, at) : undefined) ?? refuse(UNKNOWN);
  };
  for (let at = 0; at < spec.length;) {
    const char = spec.charAt(at);
    if (/[\s|]/.test(char)) at++;
    else if (/[@!]/.test(char)) at = group(at + 1);
    else if (char === '>') {
      if (start < 0) start = at;
      at = group(at + 1);
    } else if (char === '<') {
      const last = columns.at(-1);
      if (!last || start >= 0) refuse(UNKNOWN);
      at = last.to = group(at + 1);
    } else if (char === '*') {
      if (start >= 0) refuse(UNKNOWN);
      const count = argument(spec, at + 1, '{');
      const inner = count && argument(spec, count.to, '{');
      if (!inner || !/^\s*\d+\s*$/.test(count.text) || Number(count.text) > 100) refuse(UNKNOWN);
      const each = readColumns(inner.text).reduce((sum, column) => sum + column.count, 0);
      columns.push({
        from: at,
        to: inner.to,
        letter: at,
        kindTo: inner.to,
        count: Number(count.text) * each,
      });
      at = inner.to;
    } else if (/[lcrpmbwWXSDLCRJ]/.test(char)) {
      const letter = at++;
      for (;;) {
        const open = spec[at];
        if (open !== '{' && !(open === '[' && /[S]/.test(char))) break;
        at = groupEnd(spec, at) ?? refuse(UNKNOWN);
      }
      columns.push({ from: start < 0 ? letter : start, to: at, letter, kindTo: at, count: 1 });
      start = -1;
    } else refuse(`The column type ${char} is not known. Change the source of the table.`);
  }
  if (start >= 0) refuse(UNKNOWN);
  return columns;
}

/** The specification with `*{n}{...}` written out where one of these columns is in it. */
function expanded(spec: string, wanted: readonly number[]): { spec: string; columns: Column[] } {
  for (;;) {
    const columns = readColumns(spec);
    let at = 0;
    const star = columns.find((column) => {
      const from = at;
      at += column.count;
      return spec[column.letter] === '*' && wanted.some((index) => index >= from && index < at);
    });
    if (!star) return { spec, columns };
    const count = argument(spec, star.from + 1, '{');
    const inner = count && argument(spec, count.to, '{');
    if (!inner) refuse(UNKNOWN);
    spec = spec.slice(0, star.from) + inner.text.repeat(Number(count.text)) + spec.slice(star.to);
  }
}

/** The entry of a column, when it is written out. */
function columnAt(columns: readonly Column[], index: number): number {
  let at = 0;
  for (const [i, column] of columns.entries()) {
    if (at === index) return i;
    at += column.count;
  }
  return columns.length;
}

/** The table with what a change of its columns has to know, or a refusal. */
function columnsOf(state: EditState, element: SlideElement): { table: Table; count: number } {
  const { source } = state;
  const table = tableOf(state, element);
  const count = readColumns(table.columns).reduce((sum, column) => sum + column.count, 0);
  if (count !== table.align.length || count === 0) refuse(UNKNOWN);
  table.rows.forEach((row, index) => {
    if (widthOf(row) > count) refuse(`Row ${index} has more cells than the table has columns.`);
    for (const cell of row.cells) {
      const text = source.slice(cell.outer.from, cell.range.from);
      if (/\\multicolumn(?![A-Za-z])/.test(text) && !SPAN.test(text)) {
        refuse('A merged cell of this table covers an unknown number of columns.');
      }
    }
  });
  return { table, count };
}

const SPAN = /\\multicolumn\s*\{\s*(\d+)\s*\}/;

/** Writes how many columns a merged cell covers. */
function setSpan(source: string, cell: TableCell, span: number): TextChange {
  const match = SPAN.exec(source.slice(cell.outer.from, cell.range.from)) as RegExpExecArray;
  const from = cell.outer.from + match.index + match[0].lastIndexOf(match[1] as string);
  return { range: { from, to: from + (match[1] as string).length }, text: String(span) };
}

/** Writes the lines under some of the columns again. `next` gives the new first and last column, from 0. */
function partRules(
  source: string,
  table: Table,
  next: (from: number, to: number) => [number, number] | undefined,
): TextChange[] {
  const changes: TextChange[] = [];
  const gone: TextRange[] = [];
  for (const { name, range } of [
    ...table.rows.flatMap((row) => row.commands),
    ...table.commandsBelow,
  ]) {
    if (!PART_RULE.test(name)) continue;
    const text = source.slice(range.from, range.to);
    const match = /\{\s*(\d+)\s*-\s*(\d+)\s*\}$/.exec(text);
    if (!match) refuse(`${text} is not under columns that can be read. Change the source.`);
    const now = next(Number(match[1]) - 1, Number(match[2]) - 1);
    if (!now) gone.push(range);
    else {
      changes.push({
        range: { from: range.from + match.index, to: range.to },
        text:
          now[0] === Number(match[1]) - 1 && now[1] === Number(match[2]) - 1
            ? match[0]
            : `{${now[0] + 1}-${now[1] + 1}}`,
      });
    }
  }
  return [...changes, ...cut(source, gone)];
}

const specChange = (table: Table, text: string): TextChange => ({
  range: table.columnsRange,
  text,
});

export function insertColumn(
  state: EditState,
  element: SlideElement,
  options: { column?: number; cells?: readonly string[]; align?: ColumnAlign },
): void {
  const { source } = state;
  const { table, count } = columnsOf(state, element);
  const index = gap(options.column, count, 'column');
  if (options.align !== undefined) checkAlign(options.align);
  const texts = newCells(options.cells, table.rows.length, 'rows');

  // A column like the one before it. The place between two columns can be inside of `*{n}{...}`.
  const { spec, columns } = expanded(table.columns, [Math.max(0, index - 1)]);
  const like = columns[columnAt(columns, Math.max(0, index - 1))] as Column;
  const kind = options.align ? LETTERS[options.align] : spec.slice(like.letter, like.kindTo);
  const between = columns
    .slice(1)
    .map((column, i) => spec.slice(columns[i]?.to, column.from).trim());
  const edges = [spec.slice(0, columns[0]?.from).trim(), spec.slice(columns.at(-1)?.to).trim()];
  // Lines between all columns go on between the new ones.
  const line = [...between, ...edges].every((text) => /^\|+$/.test(text)) ? edges[0] : '';
  const at =
    index === count
      ? (columns.at(-1)?.to ?? 0)
      : (columns[columnAt(columns, index)] as Column).from;
  const added = index === count ? `${line}${kind}` : `${kind}${line}`;
  const changes: TextChange[] = [specChange(table, spec.slice(0, at) + added + spec.slice(at))];

  // A column that reads numbers takes text in braces.
  const wrap = (text: string): string =>
    /^[SD]/.test(kind) && !/^[-+\d.,\s]*$/.test(text) && !/^\{.*\}$/s.test(text)
      ? `{${text}}`
      : text;
  table.rows.forEach((row, i) => {
    const text = wrap(texts[i] as string);
    const inside = row.cells.find((cell) => cell.column < index && index < cell.column + cell.span);
    if (inside) {
      if (text !== '')
        refuse(`A merged cell covers the new column in row ${i}, so it takes no text.`);
      changes.push(setSpan(source, inside, inside.span + 1));
      return;
    }
    const next = row.cells.find((cell) => cell.column === index);
    if (next) {
      const { from } = trimmed(source, next.outer);
      const start = from === next.outer.to ? next.outer.from : from;
      const before = start > 0 && source[start - 1] === '&' ? ' ' : '';
      changes.push(
        insertAt(
          start,
          `${before}${index === 0 ? guarded(text) : text}${text === '' ? '' : ' '}& `,
        ),
      );
      return;
    }
    const width = widthOf(row);
    if (text === '' && (width < index || row.cells.every((cell) => isEmpty(source, cell)))) return;
    const last = row.cells.at(-1) as TableCell;
    const end = codeEnd(source, last.outer.from, last.outer.to);
    changes.push(
      insertAt(end, `${' &'.repeat(index - width + 1)}${text === '' ? '' : ' '}${text}`),
    );
  });
  changes.push(
    ...partRules(source, table, (from, to) => [
      from >= index ? from + 1 : from,
      to >= index ? to + 1 : to,
    ]),
  );
  finish(state, element, changes, table.rows.length, count + 1);
}

const isEmpty = (source: string, cell: TableCell): boolean =>
  codeEnd(source, cell.outer.from, cell.outer.to) === cell.outer.from;

export function deleteColumn(state: EditState, element: SlideElement, index: number): void {
  const { source } = state;
  const { table, count } = columnsOf(state, element);
  place(index, count, 'column');
  if (count === 1) refuse('This is the last column. Delete the table to take it away.');
  const { spec, columns } = expanded(table.columns, [index]);
  const at = columnAt(columns, index);
  const column = columns[at] as Column;
  const before = columns[at - 1];
  const after = columns[at + 1];
  let { from, to } = column;
  // The line on one side goes too. One that has no other beside it stays.
  if (before && (!after || spec.slice(column.to, after.from).trim() !== '')) {
    const left = spec.slice(before.to, column.from).trim();
    if (!after || left !== '') from = before.to;
  } else if (after && !before) to = after.from;
  const changes: TextChange[] = [specChange(table, spec.slice(0, from) + spec.slice(to))];

  for (const row of table.rows) {
    const i = row.cells.findIndex(
      (cell) => cell.column <= index && index < cell.column + cell.span,
    );
    const cell = row.cells[i];
    if (!cell) continue;
    const next = row.cells[i + 1];
    if (cell.span > 1) changes.push(setSpan(source, cell, cell.span - 1));
    else if (i > 0) {
      changes.push({ range: { from: cell.outer.from - 1, to: cell.outer.to }, text: '' });
    } else if (next) {
      let end = next.outer.from;
      while (end < next.outer.to && /\s/.test(source.charAt(end))) end++;
      changes.push({ range: { from: cell.outer.from, to: end }, text: '' });
    } else changes.push({ range: trimmed(source, cell.outer), text: '' });
  }
  changes.push(
    ...partRules(source, table, (first, last) => {
      const now: [number, number] = [
        first > index ? first - 1 : first,
        last >= index ? last - 1 : last,
      ];
      return now[1] < now[0] ? undefined : now;
    }),
  );
  finish(state, element, changes, table.rows.length, count - 1);
}

export function moveColumn(
  state: EditState,
  element: SlideElement,
  index: number,
  to: number,
): void {
  const { source } = state;
  const { table, count } = columnsOf(state, element);
  place(index, count, 'column');
  place(to, count, 'column');
  if (index === to) return state.selectAt(element.innerRange.from);
  const [low, high] = [Math.min(index, to), Math.max(index, to)];
  const boundary = to > index ? to + 1 : to;
  const order = reordered(count, index, to);
  const wanted = Array.from({ length: high - low + 1 }, (_, i) => low + i);
  const { spec, columns } = expanded(table.columns, wanted);
  const first = columnAt(columns, low);
  let text = '';
  let done = 0;
  for (const i of wanted) {
    const slot = columns[first + i - low] as Column;
    const from = columns[first + (order[i] as number) - low] as Column;
    text += spec.slice(done, slot.from) + spec.slice(from.from, from.to);
    done = slot.to;
  }
  const changes: TextChange[] = [specChange(table, text + spec.slice(done))];

  table.rows.forEach((row, i) => {
    if (row.cells.every((cell) => isEmpty(source, cell) && cell.span === 1)) return;
    const cells = row.cells.filter((cell) => cell.column + cell.span > low && cell.column <= high);
    const whole = cells.every((cell) => cell.column >= low && cell.column + cell.span <= high + 1);
    const moved = cells.find((cell) => cell.column <= index && index < cell.column + cell.span);
    const split = row.cells.some(
      (cell) => cell.column < boundary && boundary < cell.column + cell.span,
    );
    // A cell over all of the columns stays where it is.
    if (
      cells.length === 1 &&
      cells[0] &&
      cells[0].column <= low &&
      cells[0].column + cells[0].span > high
    )
      return;
    if (!whole || split || (moved && moved.span > 1)) {
      refuse('A merged cell covers several columns there. Change the source of the table.');
    }
    if (widthOf(row) <= high) {
      refuse(`Row ${i} has fewer cells than the table has columns. Fill it first.`);
    }
    const sorted = cells.filter((cell) => cell !== moved);
    sorted.splice(to > index ? sorted.length : 0, 0, moved as TableCell);
    cells.forEach((slot, k) => {
      const from = sorted[k] as TableCell;
      if (from === slot) return;
      const range = trimmed(source, slot.outer);
      const value = textOf(source, trimmed(source, from.outer));
      const lead = slot.column === 0 ? guarded(value) : value;
      if (range.from === range.to && value !== '') {
        const at = Math.min(slot.outer.to, slot.outer.from + (slot.column === 0 ? 0 : 1));
        const open = at === slot.outer.from && slot.column > 0 ? ' ' : '';
        changes.push(insertAt(at, `${open}${lead}${/\s/.test(source.charAt(at)) ? '' : ' '}`));
      } else changes.push({ range, text: lead });
    });
  });
  changes.push(
    ...partRules(source, table, (from, last) => {
      const now = order.flatMap((old, i) => (old >= from && old <= last ? [i] : []));
      const [a, b] = [now[0] as number, now.at(-1) as number];
      if (b - a !== last - from) {
        refuse('A line is under some of these columns only. Change the source of the table.');
      }
      return [a, b];
    }),
  );
  finish(state, element, changes, table.rows.length, count);
}

function checkAlign(align: ColumnAlign): void {
  if (!Object.hasOwn(LETTERS, align)) refuse('A column is aligned left, center or right.');
}

export function alignColumn(
  state: EditState,
  element: SlideElement,
  index: number,
  align: ColumnAlign,
): void {
  checkAlign(align);
  const { table, count } = columnsOf(state, element);
  place(index, count, 'column');
  const { spec, columns } = expanded(table.columns, [index]);
  const column = columns[columnAt(columns, index)] as Column;
  const letter = spec.charAt(column.letter);
  const replace = (from: number, to: number, text: string): string =>
    spec.slice(0, from) + text + spec.slice(to);
  let now: string;
  if (/[lcr]/.test(letter)) now = replace(column.letter, column.letter + 1, LETTERS[align]);
  else if (/[LCRJ]/.test(letter) && table.environment === 'tabulary') {
    now = replace(column.letter, column.letter + 1, LETTERS[align].toUpperCase());
  } else if (/[wW]/.test(letter)) {
    const side = argument(spec, column.letter + 1, '{') ?? refuse(UNKNOWN);
    now = replace(side.from, side.to, `{${LETTERS[align]}}`);
  } else if (/[pmbX]/.test(letter)) {
    const before = spec.slice(column.from, column.letter);
    const side = /\\(centering|raggedright|raggedleft)(?![A-Za-z])/;
    now = side.test(before)
      ? replace(
          column.from,
          column.letter,
          before.replace(side, () => SIDES[align]),
        )
      : replace(column.letter, column.letter, `>{${SIDES[align]}\\arraybackslash}`);
  } else {
    refuse(`A column of the type ${letter} has an alignment of its own. Change the source.`);
  }
  finish(state, element, [specChange(table, now)], table.rows.length, count);
}
