import { kotlinEqualsIgnoreCase, kotlinIsBlank, kotlinToIntOrNull, kotlinTrim } from './kotlinText';

/**
 * Minimal CSV selector for value artifacts. Kotlin: `engine/CsvSelector.kt`.
 *
 * Selector syntax: `csv:col=<name_or_index>,row=<index_or_"last">`
 *
 * - `csv:col=accuracy,row=last`: last data row, column named "accuracy"
 * - `csv:col=2,row=0`: first data row (0-based), third column (0-based)
 *
 * Intentionally minimal: commas split fields, a double quote toggles a quoted state and is dropped,
 * and there are no multi-line fields.
 */

function parseSelector(selector: string): { col: string; row: string } | null {
  const body = kotlinTrim(selector.startsWith('csv:') ? selector.slice('csv:'.length) : selector);
  let col: string | null = null;
  let row: string | null = null;
  for (const raw of body.split(',')) {
    const part = kotlinTrim(raw);
    if (part.startsWith('col=')) col = part.slice('col='.length);
    else if (part.startsWith('row=')) row = part.slice('row='.length);
  }
  return col !== null && row !== null ? { col, row } : null;
}

function splitRow(line: string): string[] {
  const fields: string[] = [];
  let inQuotes = false;
  let current = '';
  for (const ch of line) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ',' && !inQuotes) {
      fields.push(current);
      current = '';
    } else current += ch;
  }
  fields.push(current);
  return fields;
}

/** The cell `selector` names in the CSV text, or `null` when anything does not resolve. */
export function extractCsv(csv: string, selector: string): string | null {
  const params = parseSelector(selector);
  if (params === null) return null;
  const lines = csv.split(/\r\n|\n|\r/).filter((line) => !kotlinIsBlank(line));
  const headerLine = lines[0];
  if (headerLine === undefined) return null;
  const header = splitRow(headerLine);
  const dataRows = lines.slice(1).map(splitRow);
  if (dataRows.length === 0) return null;

  let columnIndex: number;
  const asIndex = kotlinToIntOrNull(params.col);
  if (asIndex !== null) {
    columnIndex = asIndex;
  } else {
    columnIndex = header.findIndex((name) => kotlinEqualsIgnoreCase(kotlinTrim(name), params.col));
    if (columnIndex < 0) return null;
  }

  let row: string[] | undefined;
  if (params.row.toLowerCase() === 'last') {
    row = dataRows[dataRows.length - 1];
  } else {
    const rowIndex = kotlinToIntOrNull(params.row);
    if (rowIndex === null || rowIndex < 0) return null;
    row = dataRows[rowIndex];
  }
  if (row === undefined || columnIndex < 0) return null;
  const cell = row[columnIndex];
  if (cell === undefined) return null;
  const trimmed = kotlinTrim(cell);
  return trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')
    ? trimmed.slice(1, -1)
    : trimmed;
}
