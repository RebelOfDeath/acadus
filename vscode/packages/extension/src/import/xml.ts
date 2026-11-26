/**
 * A small XML reader for the files the IntelliJ platform writes for persistent state
 * (`<project version="4"><component name="..."><option name=".." value=".."/></component></project>`).
 * It reads elements, attributes, text, comments, CDATA, the XML declaration and the five predefined
 * entities plus numeric character references. It does not read DTDs or namespaces and never expands
 * custom entities, so a hostile file cannot make it loop or grow.
 *
 * Nothing here throws: a problem comes back as `{ ok: false, error }`.
 */
export interface XmlElement {
  readonly name: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly children: readonly XmlElement[];
  /** The text directly inside the element, trimmed. */
  readonly text: string;
}

export type XmlResult = { ok: true; root: XmlElement } | { ok: false; error: string };

/** Largest file that is read, in characters. The IntelliJ state files are a few kilobytes. */
export const MAX_XML_LENGTH = 2 * 1024 * 1024;

const MAX_DEPTH = 64;

const ENTITIES: Readonly<Record<string, string>> = {
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
};

export function decodeEntities(raw: string): string {
  return raw.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z]+);/g, (whole, body: string) => {
    if (body.startsWith('#')) {
      const code =
        body[1] === 'x' ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
      if (
        !Number.isInteger(code) ||
        code < 0 ||
        code > 0x10ffff ||
        (code >= 0xd800 && code <= 0xdfff)
      ) {
        return whole;
      }
      return String.fromCodePoint(code);
    }
    return ENTITIES[body] ?? whole;
  });
}

class ParseError extends Error {}

interface MutableElement {
  name: string;
  attributes: Record<string, string>;
  children: MutableElement[];
  text: string;
}

export function parseXml(input: string): XmlResult {
  if (input.length > MAX_XML_LENGTH) return { ok: false, error: 'The file is too large to read.' };
  try {
    return {
      ok: true,
      root: new Reader(input.charCodeAt(0) === 0xfeff ? input.slice(1) : input).readDocument(),
    };
  } catch (error) {
    if (error instanceof ParseError) return { ok: false, error: error.message };
    throw error;
  }
}

const NAME_START = /[A-Za-z_:]/;
const NAME_CHAR = /[A-Za-z0-9_:.-]/;

class Reader {
  private pos = 0;

  constructor(private readonly s: string) {}

  readDocument(): XmlElement {
    this.skipMisc();
    if (this.pos >= this.s.length) throw new ParseError('The file has no XML content.');
    const root = this.readElement(0);
    this.skipMisc();
    if (this.pos < this.s.length)
      throw new ParseError('Unexpected content after the root element.');
    return root;
  }

  private fail(message: string): never {
    const line = this.s.slice(0, this.pos).split('\n').length;
    throw new ParseError(`${message} (line ${line})`);
  }

  private startsWith(text: string): boolean {
    return this.s.startsWith(text, this.pos);
  }

  private skipWhitespace(): void {
    while (this.pos < this.s.length && /\s/.test(this.s[this.pos] ?? '')) this.pos += 1;
  }

  /** Skip whitespace, comments, processing instructions and a DOCTYPE between nodes. */
  private skipMisc(): void {
    for (;;) {
      this.skipWhitespace();
      if (this.startsWith('<!--')) {
        this.skipPast('-->', 'An XML comment is not closed.');
      } else if (this.startsWith('<?')) {
        this.skipPast('?>', 'A processing instruction is not closed.');
      } else if (this.startsWith('<!DOCTYPE')) {
        this.skipPast('>', 'A DOCTYPE is not closed.');
      } else {
        return;
      }
    }
  }

  private skipPast(end: string, message: string): void {
    const index = this.s.indexOf(end, this.pos);
    if (index < 0) this.fail(message);
    this.pos = index + end.length;
  }

  private readName(): string {
    const start = this.pos;
    if (!NAME_START.test(this.s[this.pos] ?? '')) this.fail('Expected a name.');
    this.pos += 1;
    while (NAME_CHAR.test(this.s[this.pos] ?? '')) this.pos += 1;
    return this.s.slice(start, this.pos);
  }

  private readElement(depth: number): MutableElement {
    if (depth > MAX_DEPTH) this.fail('The elements are nested too deeply.');
    if (this.s[this.pos] !== '<') this.fail('Expected an element.');
    this.pos += 1;
    const name = this.readName();
    const attributes: Record<string, string> = {};
    for (;;) {
      this.skipWhitespace();
      const c = this.s[this.pos];
      if (c === '/') {
        if (this.s[this.pos + 1] !== '>') this.fail('Expected ">" after "/".');
        this.pos += 2;
        return { name, attributes, children: [], text: '' };
      }
      if (c === '>') {
        this.pos += 1;
        break;
      }
      if (c === undefined) this.fail(`The element <${name}> is not closed.`);
      const attribute = this.readName();
      this.skipWhitespace();
      if (this.s[this.pos] !== '=') this.fail(`Attribute ${attribute} has no value.`);
      this.pos += 1;
      this.skipWhitespace();
      const quote = this.s[this.pos];
      if (quote !== '"' && quote !== "'") this.fail(`The value of ${attribute} is not quoted.`);
      const end = this.s.indexOf(quote, this.pos + 1);
      if (end < 0) this.fail(`The value of ${attribute} is not closed.`);
      const value = this.s.slice(this.pos + 1, end);
      if (value.includes('<')) this.fail(`The value of ${attribute} contains "<".`);
      attributes[attribute] = decodeEntities(value);
      this.pos = end + 1;
    }
    const children: MutableElement[] = [];
    let text = '';
    for (;;) {
      if (this.pos >= this.s.length) this.fail(`The element <${name}> is not closed.`);
      if (this.startsWith('</')) {
        this.pos += 2;
        const closing = this.readName();
        this.skipWhitespace();
        if (this.s[this.pos] !== '>') this.fail('Expected ">" in a closing tag.');
        this.pos += 1;
        if (closing !== name) this.fail(`Expected </${name}> but found </${closing}>.`);
        return { name, attributes, children, text: text.trim() };
      }
      if (this.startsWith('<!--')) {
        this.skipPast('-->', 'An XML comment is not closed.');
      } else if (this.startsWith('<![CDATA[')) {
        const end = this.s.indexOf(']]>', this.pos);
        if (end < 0) this.fail('A CDATA section is not closed.');
        text += this.s.slice(this.pos + 9, end);
        this.pos = end + 3;
      } else if (this.startsWith('<?')) {
        this.skipPast('?>', 'A processing instruction is not closed.');
      } else if (this.s[this.pos] === '<') {
        children.push(this.readElement(depth + 1));
      } else {
        const next = this.s.indexOf('<', this.pos);
        const end = next < 0 ? this.s.length : next;
        text += decodeEntities(this.s.slice(this.pos, end));
        this.pos = end;
      }
    }
  }
}
