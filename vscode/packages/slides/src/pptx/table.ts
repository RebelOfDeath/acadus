/** What a PowerPoint table needs to know about a `tabular` besides its cells: rules, lines, and what cannot be shown. */

import type { Table } from '../tables';
import { argument, stripComments } from '../tex';
import type { TextRange } from '../types';

/** A line across columns `from` to `to`, both included. `width` in points. */
export interface TableRule {
  /** The row it is above. The number of rows for a line at the end. */
  row: number;
  from: number;
  to: number;
  width: number;
  /** Whether booktabs puts space around it. */
  spaced: boolean;
}

const WIDTHS: Readonly<Record<string, number>> = {
  hline: 0.4,
  toprule: 0.8,
  midrule: 0.5,
  bottomrule: 0.8,
  cmidrule: 0.3,
  cline: 0.4,
};

/** The horizontal rules, which stand between the last cell of a row and the first cell of the next one. */
export function tableRules(source: string, table: Table, range: TextRange): TableRule[] {
  const rules: TableRule[] = [];
  const last = table.align.length - 1;
  const read = (row: number, from: number, to: number) => {
    const text = stripComments(source.slice(from, Math.max(from, to)));
    const pattern =
      /\\(hline|toprule|midrule|bottomrule|cmidrule|cline)(?![a-zA-Z])(?:\s*(?:\[[^\]]*\]|\([^)]*\)))*(?:\s*\{\s*(\d+)\s*-\s*(\d+)\s*\})?/g;
    for (const [, name = '', first, end] of text.matchAll(pattern)) {
      rules.push({
        row,
        from: first === undefined ? 0 : Number(first) - 1,
        to: end === undefined ? last : Number(end) - 1,
        width: WIDTHS[name] ?? 0.4,
        spaced: name.endsWith('rule'),
      });
    }
  };
  let from = range.from;
  table.rows.forEach((row, index) => {
    const first = row.cells[0];
    const end = row.cells.at(-1);
    if (!first || !end) return;
    read(index, from, first.range.from);
    from = end.range.to;
  });
  read(table.rows.length, from, range.to);
  return rules;
}

/** Column edges, from 0 for the left edge, that have a vertical line. */
export function verticalLines(columns: string): Set<number> {
  const edges = new Set<number>();
  let count = 0;
  const read = (text: string) => {
    for (let at = 0; at < text.length; at++) {
      const char = text.charAt(at);
      if (char === '|') edges.add(count);
      else if (char === '*') {
        const times = argument(text, at + 1, '{');
        const inner = times && argument(text, times.to, '{');
        if (!inner) return;
        for (let i = 0; i < Math.min(100, Number(times.text) || 0); i++) read(inner.text);
        at = inner.to - 1;
      } else if (/[@!><]/.test(char)) at = (argument(text, at + 1, '{')?.to ?? at + 1) - 1;
      else if (/[a-zA-Z]/.test(char)) {
        count++;
        for (let group = argument(text, at + 1, '{'); group; group = argument(text, at + 1, '{')) {
          at = group.to - 1;
        }
      }
    }
  };
  read(columns);
  return edges;
}

/** Why a PowerPoint table cannot hold this one, as a sentence. */
export function tableProblem(source: string, table: Table): string | undefined {
  if (table.special) return 'A column of it aligns numbers at the decimal point.';
  if (table.align.length === 0 || table.rows.length === 0) return 'It has no cells.';
  // Text between columns, such as `@{--}`, has no cell to be in. Space is measured.
  for (const [, , between = ''] of table.columns.matchAll(
    /([@!])\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g,
  )) {
    if (!/^(\\(extracolsep\{\\fill\}|hspace\*?\{[^}]*\}|quad|,|;|\s)|\s)*$/.test(between)) {
      return 'It has text between its columns.';
    }
  }
  if (
    />\s*\{(?!\s*\\(?:centering|raggedright|raggedleft)(?:\\arraybackslash)?\s*\})/.test(
      table.columns,
    )
  ) {
    return 'A column of it changes the look of its cells.';
  }
  for (const { cells } of table.rows) {
    const width = cells.reduce((sum, { span }) => sum + span, 0);
    if (width > table.align.length) return 'A row has more cells than the table has columns.';
    for (const { range } of cells) {
      const text = source.slice(range.from, range.to);
      const command =
        /\\(begin|diagbox|makecell|rotatebox|slashbox|includegraphics)(?![a-zA-Z])/.exec(text);
      if (command) return `A cell uses \\${command[1] ?? ''}.`;
    }
  }
  return undefined;
}
