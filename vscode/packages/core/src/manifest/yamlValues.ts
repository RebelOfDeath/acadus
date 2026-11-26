import {
  type Document,
  isAlias,
  isMap,
  isScalar,
  isSeq,
  type Node,
  parseDocument,
  type ParseOptions,
  Scalar,
  type DocumentOptions,
  type SchemaOptions,
  type ToStringOptions,
  type CreateNodeOptions,
} from 'yaml';
import { javaDoubleToString } from './javaFormat';

/**
 * YAML as the Kotlin plugin reads it. The plugin loads with SnakeYAML (YAML 1.1) and looks at values as
 * `String`, `Int`, `Long`, `Double`, `Boolean`, `List` and `Map` only. This module loads with the `yaml`
 * package in its 1.1 mode and keeps what that distinction needs: an integer and a float are different
 * kinds (`2` and `2.0` read differently, and print differently), maps keep their insertion order, and a
 * repeated key keeps the position of the first and the value of the last.
 */

/** A YAML float. JavaScript numbers cannot tell `2` from `2.0`, so a float is wrapped. */
export class YamlFloat {
  constructor(readonly value: number) {}
}

/** A value of a loaded document. Integers are `number`, or `bigint` beyond the safe range. */
export type YamlValue =
  null | boolean | number | bigint | string | YamlFloat | YamlValue[] | YamlMap;

/** A mapping; keys are loaded values too (`yes: 1` has the key `true`), in file order. */
export type YamlMap = Map<YamlValue, YamlValue>;

export function isYamlMap(value: unknown): value is YamlMap {
  return value instanceof Map;
}

export function isYamlList(value: unknown): value is YamlValue[] {
  return Array.isArray(value);
}

export function isYamlInt(value: unknown): value is number | bigint {
  return typeof value === 'number' || typeof value === 'bigint';
}

/** A YAML number of any kind, as Kotlin's `as? Number`. */
export function isYamlNumber(value: unknown): value is number | bigint | YamlFloat {
  return isYamlInt(value) || value instanceof YamlFloat;
}

/** The value for a string key, or `undefined`. Kotlin: `map["key"]`. */
export function yamlGet(map: YamlMap, key: string): YamlValue | undefined {
  return map.get(key);
}

/**
 * The text Kotlin's `toString()` gives a loaded value: `null`, `true`, `3`, `2.0`, `[a, b]`, `{k=v}`.
 * It reaches users in problem messages and in environment variable values.
 */
export function kotlinToString(value: YamlValue | undefined): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean' || typeof value === 'number' || typeof value === 'bigint') {
    return String(value);
  }
  if (value instanceof YamlFloat) return javaDoubleToString(value.value);
  if (Array.isArray(value)) return `[${value.map(kotlinToString).join(', ')}]`;
  return `{${[...value].map(([k, v]) => `${kotlinToString(k)}=${kotlinToString(v)}`).join(', ')}}`;
}

// --- Loading --------------------------------------------------------------------------------

const TRUE_WORDS = /^(?:yes|Yes|YES|true|True|TRUE|on|On|ON)$/;
const FALSE_WORDS = /^(?:no|No|NO|false|False|FALSE|off|Off|OFF)$/;

function boolStringify(
  { value, source }: { value: unknown; source?: string },
  ctx: { options: { trueStr: string; falseStr: string } },
): string {
  const pattern = value ? TRUE_WORDS : FALSE_WORDS;
  if (source && pattern.test(source)) return source;
  return value ? ctx.options.trueStr : ctx.options.falseStr;
}

const trueTag = {
  identify: (value: unknown) => value === true,
  default: true,
  tag: 'tag:yaml.org,2002:bool',
  test: TRUE_WORDS,
  resolve: () => new Scalar(true),
  stringify: boolStringify,
};
const falseTag = {
  identify: (value: unknown) => value === false,
  default: true,
  tag: 'tag:yaml.org,2002:bool',
  test: FALSE_WORDS,
  resolve: () => new Scalar(false),
  stringify: boolStringify,
};

/**
 * SnakeYAML and PyYAML (which acadus-exp reads the manifest with) turn `yes`, `no`, `on`, `off` and
 * `true`, `false` in three spellings into booleans. They do not do this for a bare `y` or `n`, which the
 * `yaml` package's 1.1 schema does, so the two boolean tags are replaced.
 */
function withSnakeYamlBooleans(tags: unknown[]): unknown[] {
  const out: unknown[] = [];
  let sawTrue = false;
  let sawFalse = false;
  for (const tag of tags) {
    const t = tag as { tag?: string; test?: RegExp; default?: unknown };
    if (t.tag === 'tag:yaml.org,2002:bool' && t.test instanceof RegExp) {
      if (t.test.test('yes') && !sawTrue) {
        out.push(trueTag);
        sawTrue = true;
      } else if (t.test.test('no') && !sawFalse) {
        out.push(falseTag);
        sawFalse = true;
      }
      continue;
    }
    out.push(tag);
  }
  return out;
}

/** The `yaml` options of every read and write of `.acadus/manifest.yaml`. */
export const YAML_PARSE_OPTIONS: ParseOptions & DocumentOptions & SchemaOptions = {
  version: '1.1',
  schema: 'yaml-1.1',
  // SnakeYAML lets a repeated key win over the earlier one.
  uniqueKeys: false,
  customTags: withSnakeYamlBooleans as never,
  prettyErrors: false,
};

/** Output options that keep a file's lines as they are: no folding of long text. */
export const YAML_STRING_OPTIONS: ToStringOptions & CreateNodeOptions = {
  indent: 2,
  lineWidth: 0,
  minContentWidth: 0,
  // `{a: 1}` and `[x, y]`, as the manifest docs and the plugin's own files write them.
  flowCollectionPadding: false,
};

/** A manifest that is not valid YAML. `message` is the parser's, for "Failed to read manifest: ...". */
export class YamlSyntaxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'YamlSyntaxError';
  }
}

/** Parse `text` and fail on any syntax error. A text with no content (empty or only comments) has `contents === null`. */
export function parseYamlDocument(text: string): Document.Parsed {
  const doc = parseDocument(text, YAML_PARSE_OPTIONS);
  const first = doc.errors[0];
  if (first) throw new YamlSyntaxError(first.message);
  return doc;
}

// --- Plain values ---------------------------------------------------------------------------

const INT_SOURCE =
  /^[-+]?(?:0b[01_]+|0[0-7_]+|0|[1-9][0-9_]*|0x[0-9a-fA-F_]+|[1-9][0-9_]*(?::[0-5]?[0-9])+)$/;
const MAX_NODES = 2_000_000;

function intFromSource(raw: string): number | bigint | undefined {
  const text = raw.replace(/_/g, '');
  const negative = text.startsWith('-');
  const body = text.replace(/^[-+]/, '');
  let value: bigint;
  try {
    if (/^0b/.test(body)) value = BigInt(`0b${body.slice(2)}`);
    else if (/^0x/.test(body)) value = BigInt(`0x${body.slice(2)}`);
    else if (/^0[0-7]+$/.test(body)) value = BigInt(`0o${body.slice(1)}`);
    else if (body.includes(':')) {
      value = body.split(':').reduce((acc, part) => acc * 60n + BigInt(part), 0n);
    } else value = BigInt(body);
  } catch {
    return undefined;
  }
  if (negative) value = -value;
  return value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER)
    ? Number(value)
    : value;
}

/** Converts a parsed document to plain values the way SnakeYAML's `Yaml.load` builds objects. */
export function yamlToPlain(doc: Document.Parsed, text: string): YamlValue {
  let visited = 0;

  const scalar = (node: Scalar): YamlValue => {
    const value: unknown = node.value;
    if (typeof value === 'number') {
      const range = node.range;
      const raw = range ? text.slice(range[0], range[1]).trim() : '';
      if (Number.isFinite(value) && INT_SOURCE.test(raw)) {
        const exact = intFromSource(raw);
        if (exact !== undefined) return exact;
      }
      return new YamlFloat(value);
    }
    if (typeof value === 'bigint') return value;
    if (value === null || value === undefined) return null;
    if (typeof value === 'string' || typeof value === 'boolean') return value;
    if (value instanceof Date) return value.toISOString();
    return JSON.stringify(value) ?? '';
  };

  const convert = (node: unknown, depth: number): YamlValue => {
    if (++visited > MAX_NODES) throw new YamlSyntaxError('The document expands to too many nodes.');
    if (depth > 500) throw new YamlSyntaxError('The document is nested too deeply.');
    if (node === null || node === undefined) return null;
    if (isAlias(node)) return convert(node.resolve(doc), depth + 1);
    if (isScalar(node)) return scalar(node);
    if (isSeq(node)) return node.items.map((item) => convert(item, depth + 1));
    if (isMap(node)) {
      const out: YamlMap = new Map();
      for (const pair of node.items) {
        const keyNode = pair.key as Node | null;
        // In the 1.1 schema the plain key `<<` resolves to the merge marker, a symbol.
        if (isScalar(keyNode) && typeof keyNode.value === 'symbol') {
          const sources = isSeq(pair.value) ? pair.value.items : [pair.value];
          for (const source of sources) {
            const resolved = isAlias(source) ? source.resolve(doc) : source;
            const merged = convert(resolved, depth + 1);
            if (isYamlMap(merged)) {
              for (const [k, v] of merged) if (!out.has(k)) out.set(k, v);
            }
          }
          continue;
        }
        out.set(convert(keyNode, depth + 1), convert(pair.value, depth + 1));
      }
      return out;
    }
    return JSON.stringify(node) ?? '';
  };

  return convert(doc.contents, 0);
}

/** Load `text` as SnakeYAML would: `null` for an empty document, the plain value otherwise. Throws {@link YamlSyntaxError}. */
export function loadYaml(text: string): YamlValue {
  const doc = parseYamlDocument(text);
  return yamlToPlain(doc, text);
}
