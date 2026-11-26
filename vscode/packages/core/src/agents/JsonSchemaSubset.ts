import type { JsonValue } from '../model/json';

/**
 * Checks a JSON value against a small subset of JSON Schema, and pulls the JSON out of a model reply.
 * Kotlin: `JsonSchemaSubset`. No JSON Schema library is used, so the subset stays the same as the plugin's:
 * - `type`: `object`, `array`, `string`, `number`, `integer`, `boolean`, `null`, or an array of those
 * - `required`: names an object must have
 * - `properties`: a schema per property. Properties not listed are allowed
 * - `enum`: the allowed values
 * - `items`: one schema for every array element
 *
 * Every other keyword is ignored, so a schema that uses more than the subset is checked less strictly,
 * never more.
 */

type Json = JsonValue | undefined;

function isObject(value: unknown): value is Record<string, JsonValue> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function matchesType(type: string, value: JsonValue): boolean {
  switch (type) {
    case 'object':
      return isObject(value);
    case 'array':
      return Array.isArray(value);
    case 'string':
      return typeof value === 'string';
    case 'boolean':
      return typeof value === 'boolean';
    case 'null':
      return value === null;
    case 'number':
      return isNumber(value);
    case 'integer':
      return isNumber(value) && Math.floor(value) === value;
    default:
      return false;
  }
}

function typeName(value: JsonValue): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (isObject(value)) return 'object';
  if (typeof value === 'string') return 'string';
  if (isNumber(value)) return 'number';
  return 'boolean';
}

function deepEqual(a: JsonValue, b: JsonValue): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => deepEqual(item, b[i] as JsonValue));
  }
  if (isObject(a) && isObject(b)) {
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every(
        (key) => Object.hasOwn(b, key) && deepEqual(a[key] as JsonValue, b[key] as JsonValue),
      )
    );
  }
  return false;
}

function check(schema: Json, value: JsonValue, path: string, errors: string[]): void {
  if (!isObject(schema)) return;

  const type = schema['type'];
  if (type !== undefined) {
    let allowed: string[] = [];
    if (typeof type === 'string') allowed = [type];
    else if (Array.isArray(type)) {
      allowed = type.filter((item): item is string => typeof item === 'string');
    }
    if (allowed.length > 0 && !allowed.some((name) => matchesType(name, value))) {
      errors.push(`${path}: expected ${allowed.join(' or ')}, got ${typeName(value)}`);
      return;
    }
  }

  const allowedValues = schema['enum'];
  if (Array.isArray(allowedValues) && !allowedValues.some((item) => deepEqual(item, value))) {
    errors.push(
      `${path}: must be one of ${allowedValues.map((item) => JSON.stringify(item)).join(', ')}`,
    );
  }

  if (isObject(value)) {
    const required = schema['required'];
    if (Array.isArray(required)) {
      for (const name of required) {
        if (typeof name !== 'string') continue;
        if (!Object.hasOwn(value, name))
          errors.push(`${path}: missing required property "${name}"`);
      }
    }
    const properties = schema['properties'];
    if (isObject(properties)) {
      for (const [key, propertySchema] of Object.entries(properties)) {
        if (Object.hasOwn(value, key))
          check(propertySchema, value[key] as JsonValue, `${path}.${key}`, errors);
      }
    }
  }

  if (Array.isArray(value)) {
    const items = schema['items'];
    if (items !== undefined) {
      value.forEach((item, index) => check(items, item, `${path}[${index}]`, errors));
    }
  }
}

/** The violations, each as a path and a message. Empty means the value satisfies the schema. */
export function validateJsonSchema(schema: JsonValue, value: JsonValue): string[] {
  const errors: string[] = [];
  check(schema, value, '$', errors);
  return errors;
}

const FENCE = /```(?:json|JSON)?\s*\n(.*?)```/s;

function parse(text: string): { value: JsonValue } | null {
  if (text.length === 0) return null;
  try {
    return { value: JSON.parse(text) as JsonValue };
  } catch {
    return null;
  }
}

/**
 * The JSON value in `reply`. A reply is often wrapped in a Markdown fence or in a sentence, so this tries
 * the whole text, then a fenced block, then the span from the first `{` to the last `}`, then the span from
 * the first `[` to the last `]`. `null` when none of them parses (a reply of the JSON text `null` is
 * `{ value: null }`).
 */
export function extractJsonReply(reply: string): { value: JsonValue } | null {
  const text = reply.trim();
  const whole = parse(text);
  if (whole) return whole;
  const fenced = FENCE.exec(text);
  if (fenced) {
    const inner = parse((fenced[1] ?? '').trim());
    if (inner) return inner;
  }
  for (const [open, close] of [
    ['{', '}'],
    ['[', ']'],
  ] as const) {
    const start = text.indexOf(open);
    const end = text.lastIndexOf(close);
    if (start >= 0 && end > start) {
      const span = parse(text.slice(start, end + 1));
      if (span) return span;
    }
  }
  return null;
}

/** Parse the text of a schema, or `undefined` when it is not JSON. */
export function parseSchema(schema: string): { value: JsonValue } | undefined {
  return parse(schema) ?? undefined;
}

export const JsonSchemaSubset = {
  validate: validateJsonSchema,
  extractJson: extractJsonReply,
  parseSchema,
};
