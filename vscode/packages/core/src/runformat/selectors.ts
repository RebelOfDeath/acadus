import { JavaFormatError, javaFormatDouble, kotlinToDoubleOrNull } from './javaFormat';
import {
  compactJson,
  type JsonNode,
  JsonNumber,
  JsonObjectNode,
  JsonSyntaxError,
  parseLosslessJson,
} from './LosslessJson';
import {
  kotlinEqualsIgnoreCase,
  kotlinLines,
  kotlinIsBlank,
  kotlinToIntOrNull,
  kotlinTrim,
} from './kotlinText';

/** A format that the run format does not fix and so does not hash. Kotlin: `UnsupportedFormatException`. */
export class UnsupportedFormatError extends Error {
  override readonly name = 'UnsupportedFormatError';
}

type SelectorPart = { key: string } | { index: number };

function parseJsonSelector(selector: string): SelectorPart[] | null {
  let s = kotlinTrim(selector);
  if (s.startsWith('json:')) s = s.slice('json:'.length);
  else if (s.startsWith('$')) s = s.slice(1);
  else return null;
  if (s.length === 0) return [];
  const parts: SelectorPart[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s.charAt(i);
    if (c === '.') {
      i++;
      const start = i;
      while (i < s.length && s.charAt(i) !== '.' && s.charAt(i) !== '[') i++;
      if (i === start) return null;
      parts.push({ key: s.slice(start, i) });
    } else if (c === '[') {
      i++;
      const start = i;
      while (i < s.length && s.charAt(i) !== ']') i++;
      if (i >= s.length) return null;
      const index = kotlinToIntOrNull(s.slice(start, i));
      if (index === null) return null;
      parts.push({ index });
      i++;
    } else return null;
  }
  return parts;
}

/**
 * The JSON selector: `json:<path>` or `$<path>`, a path of `.key` and `[index]` segments. Returns the text of the
 * selected value (a string unquoted, a number as the file wrote it, `true`, `false`, `null`, an object or array as
 * compact JSON), or `null` when nothing is found. Kotlin: `JsonSelector.extract`.
 */
export function extractJson(json: string, selector: string): string | null {
  let current: JsonNode;
  try {
    current = parseLosslessJson(json);
  } catch (error) {
    if (error instanceof JsonSyntaxError) return null;
    throw error;
  }
  const parts = parseJsonSelector(selector);
  if (parts === null) return null;
  for (const part of parts) {
    if ('key' in part) {
      if (!(current instanceof JsonObjectNode)) return null;
      const next = current.entries.get(part.key);
      if (next === undefined) return null;
      current = next;
    } else {
      if (!Array.isArray(current)) return null;
      const next = current[part.index];
      if (part.index < 0 || next === undefined) return null;
      current = next;
    }
  }
  if (typeof current === 'string') return current;
  if (current === null) return 'null';
  if (typeof current === 'boolean') return current ? 'true' : 'false';
  if (current instanceof JsonNumber) return current.literal;
  try {
    return compactJson(current);
  } catch (error) {
    // A selected value nested so deeply that writing it overflows the stack finds nothing.
    if (error instanceof RangeError) return null;
    throw error;
  }
}

function parseCsvSelector(selector: string): { col: string; row: string } | null {
  const body = kotlinTrim(selector.startsWith('csv:') ? selector.slice(4) : selector);
  let col: string | null = null;
  let row: string | null = null;
  for (const raw of body.split(',')) {
    const part = kotlinTrim(raw);
    if (part.startsWith('col=')) col = part.slice(4);
    else if (part.startsWith('row=')) row = part.slice(4);
  }
  return col !== null && row !== null ? { col, row } : null;
}

function splitCsvRow(line: string): string[] {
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

/**
 * The CSV selector `csv:col=<name or index>,row=<index or last>`. The cell is trimmed. `null` when the selector,
 * the column or the row does not exist. Kotlin: `CsvSelector.extract`.
 */
export function extractCsv(csv: string, selector: string): string | null {
  const params = parseCsvSelector(selector);
  if (params === null) return null;
  const lines = kotlinLines(csv).filter((line) => !kotlinIsBlank(line));
  if (lines.length === 0) return null;
  const header = splitCsvRow(lines[0] ?? '');
  const dataRows = lines.slice(1).map(splitCsvRow);
  if (dataRows.length === 0) return null;

  let colIndex = kotlinToIntOrNull(params.col);
  if (colIndex === null) {
    const found = header.findIndex((cell) => kotlinEqualsIgnoreCase(kotlinTrim(cell), params.col));
    if (found < 0) return null;
    colIndex = found;
  }
  let row: string[] | undefined;
  if (params.row.toLowerCase() === 'last') row = dataRows[dataRows.length - 1];
  else {
    const rowIndex = kotlinToIntOrNull(params.row);
    if (rowIndex === null || rowIndex < 0) return null;
    row = dataRows[rowIndex];
  }
  if (row === undefined) return null;
  const cell = colIndex < 0 ? undefined : row[colIndex];
  if (cell === undefined) return null;
  const trimmed = kotlinTrim(cell);
  return trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')
    ? trimmed.slice(1, -1)
    : trimmed;
}

/** The text a selector extracts from `content`: a `csv:` prefix picks the CSV selector, anything else the JSON selector. */
export function extractValue(content: string, selector: string): string | null {
  return selector.startsWith('csv:')
    ? extractCsv(content, selector)
    : extractJson(content, selector);
}

const SPEC = /%(\d+\$)?([-#+ 0,(<]*)(\d+)?(\.\d+)?([a-zA-Z%])/g;

function requireSupported(format: string): void {
  for (const match of format.matchAll(SPEC)) {
    const index = match[1] ?? '';
    const flags = match[2] ?? '';
    const c = match[5] ?? '';
    if ('sSbBhHeEgGaAntT'.includes(c)) {
      throw new UnsupportedFormatError(
        `The format conversion %${c} in '${format}' is not supported: only %f is, with the flags - + space 0 , (.`,
      );
    }
    if (index.length > 0 || flags.includes('<')) {
      throw new UnsupportedFormatError(
        `An argument index or the < flag in the format '${format}' is not supported.`,
      );
    }
    if (flags.includes('#')) {
      throw new UnsupportedFormatError(`The # flag in the format '${format}' is not supported.`);
    }
  }
}

function precisionOf(text: string): number {
  return kotlinToIntOrNull(text) ?? 2;
}

function applyFormat(raw: string, format: string | null | undefined, strict: boolean): string {
  if (format === null || format === undefined) return raw;
  const number = kotlinToDoubleOrNull(raw);
  if (number === null) return raw;
  try {
    // printf patterns ("%.4f", "%.1f%%") go straight to the Java formatter.
    if (format.startsWith('%')) {
      if (strict) requireSupported(format);
      return javaFormatDouble(format, number);
    }
    if (format.endsWith('%')) {
      const spec = format.slice(0, -1);
      const precision = precisionOf(spec.startsWith('.') ? spec.slice(1) : spec);
      return `${javaFormatDouble(`%.${precision}f`, number * 100)}%`;
    }
    if (format.endsWith('f')) {
      const spec = format.slice(0, -1);
      const precision = precisionOf(spec.startsWith('.') ? spec.slice(1) : spec);
      return javaFormatDouble(`%.${precision}f`, number);
    }
    if (strict) requireSupported(format);
    return javaFormatDouble(format, number);
  } catch (error) {
    if (error instanceof UnsupportedFormatError) throw error;
    // Wherever `String.format` throws, the text stays. Anything else is a bug in this port and must not hide.
    if (error instanceof JavaFormatError) return raw;
    throw error;
  }
}

/**
 * Turns the extracted text into the value a binding shows. Text that is not a number, or no format, leaves the
 * text as it is; wherever Java's `String.format` throws, the text stays too. Formatting is done as in the root
 * locale. Any Java conversion is allowed here; {@link formatValueStrict} is the form that is hashed.
 * Kotlin: `JsonSelector.formatValue`.
 */
export function formatValue(raw: string, format: string | null | undefined): string {
  return applyFormat(raw, format, false);
}

/**
 * {@link formatValue} for what an output hash covers: it refuses a format whose conversion is outside the set the
 * run format fixes (literal text, `%%`, and `%[flags][width][.precision]f` with the flags `-`, `+`, space, `0`, `,`,
 * `(`) by throwing an {@link UnsupportedFormatError}, since another implementation could not reproduce the value.
 * Kotlin: `JsonSelector.formatValueStrict`.
 */
export function formatValueStrict(raw: string, format: string | null | undefined): string {
  return applyFormat(raw, format, true);
}
