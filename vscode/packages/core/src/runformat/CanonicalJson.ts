import type { JsonValue } from '../model/json';
import {
  type JsonNode,
  JsonNumber,
  JsonObjectNode,
  parseLosslessJson,
  quoteJsonString,
} from './LosslessJson';

/** Params, or a number in them, that the fingerprint rules cannot hash. Kotlin: `FingerprintException`. */
export class FingerprintError extends Error {
  override readonly name = 'FingerprintError';
}

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

/**
 * A JSON number as the text wrote it, as `Number.prototype.toString` prints it. Integers go through `BigInt`, so
 * one beyond 2^53 - 1 is refused instead of silently rounded. Kotlin: `CanonicalJson.number`.
 */
export function canonicalNumber(literal: string): string {
  if (!/[.eE]/.test(literal)) {
    const integer = BigInt(literal);
    const magnitude = integer < 0n ? -integer : integer;
    if (magnitude > MAX_SAFE) {
      throw new FingerprintError(
        `params integer ${literal} is beyond 2^53 - 1; pass it as a string`,
      );
    }
    return integer.toString();
  }
  return canonicalDouble(Number(literal));
}

function canonicalDouble(x: number): string {
  if (!Number.isFinite(x)) throw new FingerprintError('params cannot hold NaN or infinity');
  return String(x);
}

function encodeNode(node: JsonNode | JsonValue, out: string[]): void {
  if (node === null) out.push('null');
  else if (typeof node === 'boolean') out.push(node ? 'true' : 'false');
  else if (typeof node === 'string') out.push(quoteJsonString(node));
  else if (typeof node === 'number') {
    // A JavaScript number has lost its literal. A whole number outside the safe range that prints as plain
    // digits is refused like an integer literal; from 1e21 on it prints as `1e+21`, a double literal.
    if (
      Number.isInteger(node) &&
      Math.abs(node) > Number.MAX_SAFE_INTEGER &&
      Math.abs(node) < 1e21
    ) {
      throw new FingerprintError(
        `params integer ${String(node)} is beyond 2^53 - 1; pass it as a string`,
      );
    }
    out.push(canonicalDouble(node));
  } else if (node instanceof JsonNumber) out.push(canonicalNumber(node.literal));
  else if (Array.isArray(node)) {
    out.push('[');
    node.forEach((item, i) => {
      if (i > 0) out.push(',');
      encodeNode(item, out);
    });
    out.push(']');
  } else {
    const entries: [string, JsonNode | JsonValue][] =
      node instanceof JsonObjectNode
        ? [...node.entries]
        : Object.entries(node as Record<string, JsonValue>);
    // The default sort compares UTF-16 code units, as `String.compareTo` does.
    entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    out.push('{');
    entries.forEach(([key, value], i) => {
      if (i > 0) out.push(',');
      out.push(quoteJsonString(key), ':');
      encodeNode(value, out);
    });
    out.push('}');
  }
}

/**
 * The canonical JSON of a run's params: a subset of RFC 8785. No whitespace, object keys sorted by UTF-16 code
 * units at every depth, strings with minimal escapes, numbers as ECMAScript prints them (`1.0` is `1`, `1e21` is
 * `1e+21`). NaN, infinities and integers beyond 2^53 - 1 throw a {@link FingerprintError}.
 *
 * Takes a parsed value or a {@link JsonNode} from `parseLosslessJson`, which keeps number literals.
 */
export function encodeCanonicalJson(value: JsonNode | JsonValue): string {
  const out: string[] = [];
  encodeNode(value, out);
  return out.join('');
}

/** The canonical JSON of the JSON text `text`, with number literals read as written. */
export function canonicalJsonOfText(text: string): string {
  return encodeCanonicalJson(parseLosslessJson(text));
}
