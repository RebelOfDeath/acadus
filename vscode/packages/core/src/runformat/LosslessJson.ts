/**
 * A JSON reader that keeps what `JSON.parse` loses: the text of each number (`0.50`, `1E3`, integers beyond
 * 2^53), the order of object keys (including keys that look like integers) and nothing else. Selectors read
 * numbers as written and the canonical JSON refuses large integers, so both need it. It mirrors the kotlinx
 * `JsonElement` tree: a duplicate key keeps its first position and its last value.
 */

/** A number as the file wrote it. */
export class JsonNumber {
  constructor(readonly literal: string) {}
}

/** An object whose keys keep the file's order. */
export class JsonObjectNode {
  readonly entries = new Map<string, JsonNode>();
}

export type JsonNode = null | boolean | string | JsonNumber | JsonNode[] | JsonObjectNode;

/** The text is not JSON. */
export class JsonSyntaxError extends Error {}

const NUMBER = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;

class Reader {
  private pos = 0;

  constructor(private readonly text: string) {}

  parseDocument(): JsonNode {
    this.skipSpace();
    const value = this.value();
    this.skipSpace();
    if (this.pos < this.text.length) this.fail('unexpected text after the value');
    return value;
  }

  private fail(message: string): never {
    throw new JsonSyntaxError(`${message} at offset ${this.pos}`);
  }

  private skipSpace(): void {
    while (this.pos < this.text.length) {
      const c = this.text.charCodeAt(this.pos);
      if (c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09) this.pos++;
      else break;
    }
  }

  private value(): JsonNode {
    const c = this.text.charAt(this.pos);
    if (c === '{') return this.object();
    if (c === '[') return this.array();
    if (c === '"') return this.string();
    if (this.text.startsWith('true', this.pos)) {
      this.pos += 4;
      return true;
    }
    if (this.text.startsWith('false', this.pos)) {
      this.pos += 5;
      return false;
    }
    if (this.text.startsWith('null', this.pos)) {
      this.pos += 4;
      return null;
    }
    NUMBER.lastIndex = this.pos;
    const match = NUMBER.exec(this.text);
    if (match === null) return this.fail('unexpected character');
    this.pos += match[0].length;
    return new JsonNumber(match[0]);
  }

  private object(): JsonObjectNode {
    const node = new JsonObjectNode();
    this.pos++;
    this.skipSpace();
    if (this.text.charAt(this.pos) === '}') {
      this.pos++;
      return node;
    }
    for (;;) {
      this.skipSpace();
      if (this.text.charAt(this.pos) !== '"') this.fail('expected a key');
      const key = this.string();
      this.skipSpace();
      if (this.text.charAt(this.pos) !== ':') this.fail("expected ':'");
      this.pos++;
      this.skipSpace();
      node.entries.set(key, this.value());
      this.skipSpace();
      const next = this.text.charAt(this.pos++);
      if (next === '}') return node;
      if (next !== ',') this.fail("expected ',' or '}'");
    }
  }

  private array(): JsonNode[] {
    const items: JsonNode[] = [];
    this.pos++;
    this.skipSpace();
    if (this.text.charAt(this.pos) === ']') {
      this.pos++;
      return items;
    }
    for (;;) {
      this.skipSpace();
      items.push(this.value());
      this.skipSpace();
      const next = this.text.charAt(this.pos++);
      if (next === ']') return items;
      if (next !== ',') this.fail("expected ',' or ']'");
    }
  }

  private string(): string {
    this.pos++;
    let out = '';
    for (;;) {
      if (this.pos >= this.text.length) this.fail('unterminated string');
      const c = this.text.charAt(this.pos++);
      if (c === '"') return out;
      if (c !== '\\') {
        out += c;
        continue;
      }
      const e = this.text.charAt(this.pos++);
      switch (e) {
        case '"':
        case '\\':
        case '/':
          out += e;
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
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) this.fail('bad unicode escape');
          out += String.fromCharCode(parseInt(hex, 16));
          this.pos += 4;
          break;
        }
        default:
          this.fail('bad escape');
      }
    }
  }
}

/** Parse `text`. Throws {@link JsonSyntaxError}. A byte order mark is not JSON, as in kotlinx. */
export function parseLosslessJson(text: string): JsonNode {
  try {
    return new Reader(text).parseDocument();
  } catch (error) {
    // Tens of thousands of nested brackets overflow the stack; that is a document this reader cannot take, not a crash.
    if (error instanceof RangeError) throw new JsonSyntaxError('the document is nested too deeply');
    throw error;
  }
}

/**
 * A string in double quotes with the escapes kotlinx writes: `"`, `\`, `\b`, `\t`, `\n`, `\f`, `\r`, and
 * `\u00xx` (lower-case hex) for the other characters below U+0020. Everything else is written as it is.
 */
export function quoteJsonString(text: string): string {
  let out = '"';
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    const code = text.charCodeAt(i);
    if (ch === '"') out += '\\"';
    else if (ch === '\\') out += '\\\\';
    else if (ch === '\b') out += '\\b';
    else if (ch === '\t') out += '\\t';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\f') out += '\\f';
    else if (ch === '\r') out += '\\r';
    else if (code < 0x20) out += `\\u${code.toString(16).padStart(4, '0')}`;
    else out += ch;
  }
  return `${out}"`;
}

/** `JsonElement.toString()` of kotlinx: compact JSON, keys in file order, numbers as written. */
export function compactJson(node: JsonNode): string {
  if (node === null) return 'null';
  if (typeof node === 'boolean') return node ? 'true' : 'false';
  if (typeof node === 'string') return quoteJsonString(node);
  if (node instanceof JsonNumber) return node.literal;
  if (Array.isArray(node)) return `[${node.map(compactJson).join(',')}]`;
  const parts: string[] = [];
  for (const [key, value] of node.entries)
    parts.push(`${quoteJsonString(key)}:${compactJson(value)}`);
  return `{${parts.join(',')}}`;
}
