import { javaDoubleToString, javaFormatDouble, JavaFormatError } from './javaFormat';
import { kotlinToDoubleOrNull, kotlinToIntOrNull, kotlinTrim } from './kotlinText';

/**
 * Restricted JSONPath evaluator: dotted keys and array indexes only, plus the formatting that turns the
 * extracted text into the value a binding shows. Kotlin: `engine/JsonSelector.kt`.
 *
 * Accepts the `$` prefix and the `json:` prefix of the manifest docs: `$.accuracy`, `$.results[0].value`,
 * `json:.nested.key`. A value keeps its source text: `0.50` stays `0.50`, which `JSON.parse` cannot do.
 * The reader follows kotlinx.serialization's default `Json` (what the plugin uses), including its
 * habit of taking an unquoted token such as `abc` or `NaN` as a literal.
 */

/** A format that the run format does not fix and so does not hash; see {@link formatValueStrict}. */
export class UnsupportedFormatException extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsupportedFormatException';
  }
}

// --- JSON reading ---------------------------------------------------------------------------

type JsonNode =
  | { kind: 'object'; entries: Map<string, JsonNode> }
  | { kind: 'array'; items: JsonNode[] }
  | { kind: 'literal'; content: string; isString: boolean };

class JsonSyntaxError extends Error {}

const LITERAL_STOP = new Set(['{', '}', '[', ']', ':', ',', '"', '\\', ' ', '\t', '\n', '\r']);

class JsonReader {
  private pos = 0;
  constructor(private readonly text: string) {}

  read(): JsonNode {
    const node = this.value();
    this.skipWhitespace();
    if (this.pos < this.text.length) throw new JsonSyntaxError('Expected EOF after parsing');
    return node;
  }

  private skipWhitespace(): void {
    while (this.pos < this.text.length) {
      const c = this.text.charAt(this.pos);
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r') this.pos++;
      else break;
    }
  }

  private value(): JsonNode {
    this.skipWhitespace();
    if (this.pos >= this.text.length) throw new JsonSyntaxError('Unexpected end of the input');
    const c = this.text.charAt(this.pos);
    if (c === '{') return this.object();
    if (c === '[') return this.array();
    if (c === '"') return { kind: 'literal', content: this.string(), isString: true };
    return this.literal();
  }

  private literal(): JsonNode {
    const start = this.pos;
    while (this.pos < this.text.length && !LITERAL_STOP.has(this.text.charAt(this.pos))) this.pos++;
    if (this.pos === start)
      throw new JsonSyntaxError(`Unexpected token ${this.text.charAt(start)}`);
    return { kind: 'literal', content: this.text.slice(start, this.pos), isString: false };
  }

  private string(): string {
    this.pos++; // opening quote
    let out = '';
    for (;;) {
      if (this.pos >= this.text.length) throw new JsonSyntaxError('Unterminated string');
      const c = this.text.charAt(this.pos++);
      if (c === '"') return out;
      if (c !== '\\') {
        out += c;
        continue;
      }
      const escape = this.text.charAt(this.pos++);
      switch (escape) {
        case '"':
        case '\\':
        case '/':
          out += escape;
          break;
        case 'b':
          out += '\b';
          break;
        case 'f':
          out += '\f';
          break;
        case 'n':
          out += '\n';
          break;
        case 'r':
          out += '\r';
          break;
        case 't':
          out += '\t';
          break;
        case 'u': {
          const hex = this.text.slice(this.pos, this.pos + 4);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new JsonSyntaxError('Invalid unicode escape');
          out += String.fromCharCode(Number.parseInt(hex, 16));
          this.pos += 4;
          break;
        }
        default:
          throw new JsonSyntaxError('Invalid escaped char');
      }
    }
  }

  private object(): JsonNode {
    this.pos++;
    const entries = new Map<string, JsonNode>();
    this.skipWhitespace();
    if (this.text.charAt(this.pos) === '}') {
      this.pos++;
      return { kind: 'object', entries };
    }
    for (;;) {
      this.skipWhitespace();
      if (this.text.charAt(this.pos) !== '"') throw new JsonSyntaxError('Expected quotation mark');
      const key = this.string();
      this.skipWhitespace();
      if (this.text.charAt(this.pos++) !== ':') throw new JsonSyntaxError('Expected colon');
      entries.set(key, this.value());
      this.skipWhitespace();
      const next = this.text.charAt(this.pos++);
      if (next === '}') return { kind: 'object', entries };
      if (next !== ',') throw new JsonSyntaxError('Expected end of the object or comma');
    }
  }

  private array(): JsonNode {
    this.pos++;
    const items: JsonNode[] = [];
    this.skipWhitespace();
    if (this.text.charAt(this.pos) === ']') {
      this.pos++;
      return { kind: 'array', items };
    }
    for (;;) {
      items.push(this.value());
      this.skipWhitespace();
      const next = this.text.charAt(this.pos++);
      if (next === ']') return { kind: 'array', items };
      if (next !== ',') throw new JsonSyntaxError('Expected end of the array or comma');
    }
  }
}

/** Kotlin's `printQuoted`: `"` and `\` escaped, control characters as `\b \t \n \f \r` or `\u00xx`. */
export function quoteJsonString(text: string): string {
  let out = '"';
  for (const c of text) {
    const code = c.charCodeAt(0);
    if (c === '"') out += '\\"';
    else if (c === '\\') out += '\\\\';
    else if (c === '\b') out += '\\b';
    else if (c === '\t') out += '\\t';
    else if (c === '\n') out += '\\n';
    else if (c === '\f') out += '\\f';
    else if (c === '\r') out += '\\r';
    else if (code < 0x20) out += `\\u${code.toString(16).padStart(4, '0')}`;
    else out += c;
  }
  return `${out}"`;
}

/** The compact form of `JsonElement.toString()`. */
function compact(node: JsonNode): string {
  switch (node.kind) {
    case 'literal':
      return node.isString ? quoteJsonString(node.content) : node.content;
    case 'array':
      return `[${node.items.map(compact).join(',')}]`;
    case 'object':
      return `{${[...node.entries].map(([key, value]) => `${quoteJsonString(key)}:${compact(value)}`).join(',')}}`;
  }
}

// --- Selector -------------------------------------------------------------------------------

type SelectorPart = { key: string } | { index: number };

function parseSelector(selector: string): SelectorPart[] | null {
  let s = kotlinTrim(selector);
  if (s.startsWith('json:')) s = s.slice('json:'.length);
  else if (s.startsWith('$')) s = s.slice(1);
  else return null;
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
    } else {
      return null;
    }
  }
  return parts;
}

/**
 * The value `selector` selects in the JSON text `json`, or `null` when the text is not JSON, the selector
 * does not parse, or nothing is there. A primitive gives its text (strings unquoted, numbers as written);
 * an object or array gives compact JSON.
 */
export function extractJson(json: string, selector: string): string | null {
  let root: JsonNode;
  try {
    root = new JsonReader(json).read();
  } catch (error) {
    if (error instanceof JsonSyntaxError || error instanceof RangeError) return null;
    throw error;
  }
  const parts = parseSelector(selector);
  if (parts === null) return null;
  let current: JsonNode = root;
  for (const part of parts) {
    if ('key' in part) {
      if (current.kind !== 'object') return null;
      const next = current.entries.get(part.key);
      if (next === undefined) return null;
      current = next;
    } else {
      if (current.kind !== 'array') return null;
      const next = current.items[part.index];
      if (next === undefined || part.index < 0) return null;
      current = next;
    }
  }
  return current.kind === 'literal' ? current.content : compact(current);
}

// --- Formats --------------------------------------------------------------------------------

const SPEC = /%(\d+\$)?([-#+ 0,(<]*)(\d+)?(\.\d+)?([a-zA-Z%])/g;

function requireSupported(format: string): void {
  for (const match of format.matchAll(SPEC)) {
    const index = match[1] ?? '';
    const flags = match[2] ?? '';
    const conversion = match[5] ?? '';
    if ('sSbBhHeEgGaAntT'.includes(conversion)) {
      throw new UnsupportedFormatException(
        `The format conversion %${conversion} in '${format}' is not supported: only %f is, with the flags - + space 0 , (.`,
      );
    }
    if (index.length > 0 || flags.includes('<')) {
      throw new UnsupportedFormatException(
        `An argument index or the < flag in the format '${format}' is not supported.`,
      );
    }
    if (flags.includes('#')) {
      throw new UnsupportedFormatException(
        `The # flag in the format '${format}' is not supported.`,
      );
    }
  }
}

function precisionOf(spec: string): number {
  return kotlinToIntOrNull(spec) ?? 2;
}

function format(raw: string, formatText: string | null | undefined, strict: boolean): string {
  if (formatText === null || formatText === undefined) return raw;
  const number = kotlinToDoubleOrNull(raw);
  if (number === null) return raw;
  try {
    // printf patterns ("%.4f", "%.1f%%") go straight to the formatter; checking the suffix first sent
    // "%.4f" down the ".Nf" branch, which fell back to 2 decimals.
    if (formatText.startsWith('%')) {
      if (strict) requireSupported(formatText);
      return javaFormatDouble(formatText, number);
    }
    if (formatText.endsWith('%')) {
      const spec = formatText.slice(0, -1).replace(/^\./, '');
      const formatted = javaFormatDouble(`%.${precisionOf(spec)}f`, number * 100);
      return `${formatted}%`;
    }
    if (formatText.endsWith('f')) {
      const spec = formatText.replace(/^\./, '').slice(0, -1);
      return javaFormatDouble(`%.${precisionOf(spec)}f`, number);
    }
    if (strict) requireSupported(formatText);
    return javaFormatDouble(formatText, number);
  } catch (error) {
    if (error instanceof UnsupportedFormatException) throw error;
    if (error instanceof JavaFormatError) return raw;
    throw error;
  }
}

/**
 * Turns the extracted text into the value a binding shows (`docs/run-format.md` of acadus-exp,
 * "Formats"). Text that is not a number, or no format, leaves the text as it is; wherever
 * `String.format` throws, the text stays too. Formatting is done under `Locale.ROOT`, so a machine
 * set to a locale with a `,` decimal separator writes the same value as any other. Any Java
 * conversion is allowed here; {@link formatValueStrict} is the form that is hashed.
 */
export function formatValue(raw: string, formatText: string | null | undefined): string {
  return format(raw, formatText, false);
}

/**
 * {@link formatValue} for what an output hash covers: it refuses ({@link UnsupportedFormatException}) a
 * format whose conversion is outside the set the run format fixes (literal text, `%%`, and
 * `%[flags][width][.precision]f` with the flags `-`, `+`, space, `0`, `,`, `(`; the date and time
 * conversions `%t` and `%T`, the `#` flag, the `<` flag, and argument indexes are refused), since
 * another implementation could not reproduce the value.
 */
export function formatValueStrict(raw: string, formatText: string | null | undefined): string {
  return format(raw, formatText, true);
}

export { javaDoubleToString };
