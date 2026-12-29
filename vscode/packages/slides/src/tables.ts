/** The cells of a `tabular`, for editing, measuring and export. */
import {
  argument,
  commentEnd,
  controlEnd,
  environmentName,
  groupEnd,
  skipSpace,
  VERB_COMMANDS,
  verbEnd,
} from './tex';
import type { TextRange } from './types';

export interface TableCell {
  row: number;
  column: number;
  /** Columns it covers, from `\multicolumn`. */
  span: number;
  /** Rows it covers, from `\multirow`. */
  rows: number;
  /** Its text, without `\multicolumn` and `\multirow`. */
  range: TextRange;
  align: 'left' | 'center' | 'right';
  /** The color of `\cellcolor`, as written. */
  background?: string;
  /** All between the separators around it. */
  outer: TextRange;
}

/** A command between two rows, such as `\midrule` or `\cline{1-2}`. */
export interface TableCommand {
  name: string;
  /** With its arguments. */
  range: TextRange;
}

export interface TableRow {
  /** Number of rules above the row, and whether it has a `\toprule` or another thick one. */
  rules: number;
  /** The color of `\rowcolor`, as written. */
  background?: string;
  cells: TableCell[];
  /** The commands above the row that are not a part of it. */
  commands: TableCommand[];
  /** From its color or first cell to the `\\`. */
  range: TextRange;
  /** Behind the `\\` and its space, or where the row ends without one. */
  end: number;
}

export interface Table {
  environment: string;
  /** The column specification as written. */
  columns: string;
  align: ('left' | 'center' | 'right')[];
  rows: TableRow[];
  /** Rules below the last row. */
  rulesBelow: number;
  commandsBelow: TableCommand[];
  /** Where the column specification is. */
  columnsRange: TextRange;
  /** A column reads its cells itself, as `S` does, so nothing may be put before their text. */
  special: boolean;
}

function columnAlign(spec: string): { align: Table['align']; special: boolean } {
  const align: Table['align'] = [];
  let special = false;
  const read = (text: string): void => {
    for (let at = 0; at < text.length; at++) {
      const char = text.charAt(at);
      if (char === '*') {
        const count = argument(text, at + 1, '{');
        const inner = count && argument(text, count.to, '{');
        if (!inner) return;
        const times = Math.min(100, Number(count.text) || 0);
        for (let i = 0; i < times; i++) read(inner.text);
        at = inner.to - 1;
      } else if (/[@!><]/.test(char)) {
        const group = argument(text, at + 1, '{');
        if (char === '>' && group && align.length < 200) {
          // `>{\centering}p{2cm}` and `>{\raggedleft}p{2cm}`.
          const next = text.slice(group.to).trimStart();
          const side = /\\centering/.test(group.text)
            ? 'center'
            : /\\raggedleft/.test(group.text)
              ? 'right'
              : undefined;
          if (side && /^[pmbX]/.test(next)) {
            align.push(side);
            const width = argument(text, text.indexOf(next, group.to) + 1, '{');
            at = (width?.to ?? text.indexOf(next, group.to) + 1) - 1;
            continue;
          }
        }
        at = (group?.to ?? at + 1) - 1;
      } else if (/[pmbwW]/.test(char)) {
        let group = argument(text, at + 1, '{');
        let side: Table['align'][number] = 'left';
        if (/[wW]/.test(char) && group) {
          side =
            group.text.trim() === 'c' ? 'center' : group.text.trim() === 'r' ? 'right' : 'left';
          group = argument(text, group.to, '{');
        }
        align.push(side);
        at = (group?.to ?? at + 1) - 1;
      } else if (/[lLXJ]/.test(char)) align.push('left');
      else if (/[cC]/.test(char)) align.push('center');
      else if (/[rR]/.test(char)) align.push('right');
      else if (/[SDsN.]/.test(char)) {
        special = true;
        align.push('right');
        for (let group = argument(text, at + 1, '{'); group; group = argument(text, at + 1, '{'))
          at = group.to - 1;
        const option = argument(text, at + 1, '[');
        if (option) at = option.to - 1;
      } else if (char === '{') at = (groupEnd(text, at) ?? text.length) - 1;
    }
  };
  read(spec);
  return { align, special };
}

const RULES = /^(hline|toprule|midrule|bottomrule|firsthline|lasthline|specialrule|Xhline)$/;
const ROW_COMMANDS =
  /^(cline|cmidrule|addlinespace|noalign|morecmidrules|arrayrulecolor|endhead|endfirsthead|endfoot|endlastfoot)$/;

/** Reads the table environment that starts at `range.from`. `undefined` when it is not one that can be read. */
export function parseTable(source: string, range: TextRange): Table | undefined {
  const begin = skipSpace(source, range.from);
  if (!source.startsWith('\\begin', begin)) return undefined;
  const environment = environmentName(source, begin + 6);
  if (!environment || !/^(tabular\*?|tabularx|tabulary|longtable)$/.test(environment.name))
    return undefined;
  const tag = `\\end{${environment.name}}`;
  const end = source.lastIndexOf(tag, range.to);
  if (end < environment.to) return undefined;
  let at = environment.to;
  if (/^(tabular\*|tabularx|tabulary)$/.test(environment.name))
    at = argument(source, at, '{', end)?.to ?? at;
  at = argument(source, at, '[', end)?.to ?? at;
  const spec = argument(source, at, '{', end);
  if (!spec) return undefined;
  const { align, special } = columnAlign(spec.text);
  const table: Table = {
    environment: environment.name,
    columns: spec.text,
    align,
    rows: [],
    rulesBelow: 0,
    commandsBelow: [],
    columnsRange: { from: spec.from + 1, to: spec.to - 1 },
    special,
  };

  at = spec.to;
  const newRow = (): TableRow => ({
    rules: 0,
    cells: [],
    commands: [],
    range: { from: -1, to: -1 },
    end: -1,
  });
  let row = newRow();
  let column = 0;
  while (at < end) {
    // What stands before a row: rules, colors and space.
    if (row.cells.length === 0) {
      at = skipSpace(source, at);
      if (at >= end) break;
      if (source[at] === '\\') {
        const stop = controlEnd(source, at);
        const name = source.slice(at + 1, stop);
        const skipArguments = (from: number): number => {
          let next = from;
          for (;;) {
            const group =
              argument(source, next, '[', end) ??
              argument(source, next, '{', end) ??
              (source[next] === '(' ? { to: source.indexOf(')', next) + 1 } : undefined);
            if (!group || group.to <= next) return next;
            next = group.to;
          }
        };
        if (RULES.test(name)) {
          row.rules++;
          const from = at;
          at =
            name === 'specialrule' || name === 'Xhline'
              ? skipArguments(stop)
              : (argument(source, stop, '[', end)?.to ?? stop);
          row.commands.push({ name, range: { from, to: at } });
          row.range.from = -1;
          continue;
        }
        if (ROW_COMMANDS.test(name)) {
          const from = at;
          at = skipArguments(stop);
          row.commands.push({ name, range: { from, to: at } });
          row.range.from = -1;
          continue;
        }
        if (name === 'rowcolor') {
          if (row.range.from < 0) row.range.from = at;
          const model = argument(source, stop, '[', end);
          const color = argument(source, model?.to ?? stop, '{', end);
          if (color && !model) row.background = color.text.trim();
          at = skipArguments(stop);
          continue;
        }
      }
    }
    if (row.range.from < 0) row.range.from = at;
    const cell = readCell(source, at, end);
    const from = { row: table.rows.length, column };
    row.cells.push({
      ...from,
      span: cell.span,
      rows: cell.rows,
      range: cell.range,
      align: cell.align ?? align[column] ?? 'left',
      ...(cell.background ? { background: cell.background } : {}),
      outer: { from: at, to: cell.stop },
    });
    column += cell.span;
    at = cell.next;
    if (cell.endsRow || at >= end) {
      row.range.to = cell.stop;
      row.end = at;
      table.rows.push(row);
      row = newRow();
      column = 0;
    }
  }
  table.rulesBelow = row.rules;
  table.commandsBelow = row.commands;
  const last = table.rows.at(-1);
  // A line break before the end makes no row.
  if (
    last?.cells.length === 1 &&
    last.cells[0]?.range.from === last.cells[0]?.range.to &&
    last.rules === 0 &&
    align.length > 1
  )
    table.rows.pop();
  return table;
}

function readCell(
  source: string,
  from: number,
  end: number,
): {
  range: TextRange;
  span: number;
  rows: number;
  align?: TableCell['align'];
  background?: string;
  stop: number;
  next: number;
  endsRow: boolean;
} {
  let at = from;
  let depth = 0;
  let next = end;
  let endsRow = true;
  let stop = end;
  while (at < end) {
    const char = source[at];
    if (char === '%') at = commentEnd(source, at);
    else if (char === '{') at = groupEnd(source, at, end) ?? end;
    else if (char === '&' && depth === 0) {
      stop = at;
      next = at + 1;
      endsRow = false;
      break;
    } else if (char === '\\') {
      const close = controlEnd(source, at);
      const name = source.slice(at + 1, close);
      if (depth === 0 && (name === '\\' || name === 'tabularnewline' || name === 'cr')) {
        stop = at;
        next = source[close] === '*' ? close + 1 : close;
        next = argument(source, next, '[', end)?.to ?? next;
        break;
      }
      at = close;
      if (name === 'begin') depth++;
      else if (name === 'end') depth--;
      else if (VERB_COMMANDS.has(name)) at = verbEnd(source, name, at);
    } else at++;
  }
  let a = skipSpace(source, from);
  let b = stop;
  let span = 1;
  let rows = 1;
  let align: TableCell['align'] | undefined;
  let background: string | undefined;
  const trim = (): void => {
    while (a < b && /\s/.test(source.charAt(a))) a++;
    while (b > a && /\s/.test(source.charAt(b - 1)) && source[b - 2] !== '\\') b--;
  };
  a = Math.min(a, b);
  trim();
  for (;;) {
    const name = source[a] === '\\' ? source.slice(a + 1, controlEnd(source, a)) : '';
    const args = a + 1 + name.length;
    if (name === 'multicolumn') {
      const count = argument(source, args, '{', b);
      const spec = count && argument(source, count.to, '{', b);
      const text = spec && argument(source, spec.to, '{', b);
      if (!text) break;
      span = Math.max(1, Number(count.text) || 1);
      align = columnAlign(spec.text).align[0];
      a = text.from + 1;
      b = text.to - 1;
    } else if (name === 'multirow') {
      const position = argument(source, args, '[', b);
      const count = argument(source, position?.to ?? args, '{', b);
      const struts = count && argument(source, count.to, '[', b);
      const width = count && argument(source, struts?.to ?? count.to, '{', b);
      const shift = width && argument(source, width.to, '[', b);
      const text = width && argument(source, shift?.to ?? width.to, '{', b);
      if (!text) break;
      rows = Math.max(1, Math.abs(Number(count?.text)) || 1);
      a = text.from + 1;
      b = text.to - 1;
    } else if (name === 'cellcolor') {
      const model = argument(source, args, '[', b);
      const color = argument(source, model?.to ?? args, '{', b);
      if (!color) break;
      if (!model) background = color.text.trim();
      a = color.to;
    } else break;
    trim();
  }
  return {
    range: { from: a, to: b },
    span,
    rows,
    ...(align ? { align } : {}),
    ...(background ? { background } : {}),
    stop,
    next,
    endsRow,
  };
}
