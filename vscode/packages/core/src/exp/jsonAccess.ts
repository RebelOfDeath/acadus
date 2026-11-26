import type { JsonArray, JsonObject, JsonValue } from '../model/json';
import { kotlinToDoubleOrNull } from '../runformat/javaFormat';
import { kotlinLines, kotlinIsBlank, kotlinTrim } from '../runformat/kotlinText';

/**
 * Lenient reads of the JSON acadus-exp prints, with the rules of the Kotlin helpers in `AcadusExpCli.kt`
 * (`string`, `long`, `int`, `bool`, `array`): a key that is absent, null or of another type reads as `null`.
 * A number or a boolean reads as its text through {@link string}; a string that looks like a number reads as a
 * number through {@link long} and {@link int}, as kotlinx's `longOrNull` does.
 */

export function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `JsonPrimitive.contentOrNull` of a value that is a string, a number or a boolean; `null` for everything else (JSON null included). */
export function primitiveText(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

export function getString(obj: JsonObject | null | undefined, key: string): string | null {
  return primitiveText(obj?.[key]);
}

const LONG_TEXT = /^[+-]?[0-9]+$/;

function integerOf(value: unknown): number | null {
  if (typeof value === 'number') return Number.isInteger(value) ? value : null;
  if (typeof value === 'string' && LONG_TEXT.test(value)) return Number(value);
  return null;
}

/** `longOrNull`: an integer, or a string of digits. Beyond 2^53 the value is not exact (acadus-exp prints none). */
export function getLong(obj: JsonObject | null | undefined, key: string): number | null {
  const value = integerOf(obj?.[key]);
  return value !== null && Number.isSafeInteger(value) ? value : null;
}

/** `intOrNull`: like {@link getLong} within the 32-bit range. */
export function getInt(obj: JsonObject | null | undefined, key: string): number | null {
  const value = integerOf(obj?.[key]);
  return value !== null && value >= -2147483648 && value <= 2147483647 ? value : null;
}

/** `booleanOrNull`: `true` or `false`, as a boolean or as the exact text. */
export function getBool(obj: JsonObject | null | undefined, key: string): boolean | null {
  const value = obj?.[key];
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return null;
}

/** `doubleOrNull`: a number, or a string that Kotlin's `toDoubleOrNull` reads. `null` for JSON null. */
export function getDouble(value: unknown): number | null {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') return kotlinToDoubleOrNull(value);
  return null;
}

export function getArray(obj: JsonObject | null | undefined, key: string): JsonArray | null {
  const value = obj?.[key];
  return Array.isArray(value) ? value : null;
}

export function getObject(obj: JsonObject | null | undefined, key: string): JsonObject | null {
  const value = obj?.[key];
  return isObject(value) ? value : null;
}

/** The texts of the string, number and boolean items of an array; other items are skipped. */
export function textList(value: JsonValue | undefined | null): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const text = primitiveText(item);
    return text === null ? [] : [text];
  });
}

/** Parse `text` as a JSON object; `null` for anything else or for text that is not JSON. */
export function parseJsonObject(text: string): JsonObject | null {
  try {
    const value: unknown = JSON.parse(text);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

/** The last non-blank line of `stdout`, when it is a JSON object (Kotlin: `AcadusExpCli.lastJsonLine`). */
export function lastJsonLine(stdout: string): JsonObject | null {
  const lines = kotlinLines(stdout);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i] ?? '';
    if (kotlinIsBlank(line)) continue;
    const trimmed = kotlinTrim(line);
    return trimmed.startsWith('{') ? parseJsonObject(trimmed) : null;
  }
  return null;
}
