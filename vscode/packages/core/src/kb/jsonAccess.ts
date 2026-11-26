/**
 * Small readers for parsed JSON of unknown shape, with the semantics of the Kotlin plugin's
 * `kotlinx.serialization.json` accessors: a value of the wrong kind reads as absent.
 */

export type JsonObject = Record<string, unknown>;

export function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function asObject(value: unknown): JsonObject | undefined {
  return isObject(value) ? value : undefined;
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** The objects of an array, skipping anything else. */
export function objectsOf(value: unknown): JsonObject[] {
  return asArray(value).filter(isObject);
}

/**
 * Kotlin's `JsonPrimitive.contentOrNull`: the text of a string, number or boolean, and `undefined` for
 * `null`, objects and arrays.
 */
export function contentOrNull(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return undefined;
}

/**
 * The text of a YAML or JSON scalar (`toString()` in Kotlin): strings, numbers, booleans and dates;
 * `undefined` for `null`, objects and arrays, which Kotlin would print as noise.
 */
export function scalarText(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint')
    return String(value);
  if (value instanceof Date) return value.toISOString();
  return undefined;
}

/** A string value only (Kotlin: a primitive with `isString`). */
export function stringOrNull(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** Kotlin's `intOrNull`: an integral number, or a string that reads as an integer. */
export function intOrNull(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isInteger(value) ? value : undefined;
  if (typeof value === 'string' && /^[+-]?\d+$/.test(value)) {
    const n = Number(value);
    return Number.isSafeInteger(n) ? n : undefined;
  }
  return undefined;
}

/** Kotlin's `doubleOrNull`: a number, or a string that reads as one. */
export function doubleOrNull(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return undefined;
}

/** Kotlin's `booleanOrNull`: `true` or `false` as a boolean, or the text `true` or `false`. */
export function booleanOrNull(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
}

/** Parse a JSON object, or `undefined` for anything that is not one. */
export function parseJsonObject(text: string): JsonObject | undefined {
  try {
    return asObject(JSON.parse(text));
  } catch {
    return undefined;
  }
}
