import type { JsonValue } from '../model/json';
import { quoteJsonString } from '../runformat/LosslessJson';

/**
 * JSON text as kotlinx `Json { prettyPrint = true }` writes it: four-space indent, `"key": value`, one element
 * per line, `[]` and `{}` for empty containers. Object keys keep their insertion order. A property whose value is
 * `undefined` is left out; `null` is written. Run records and exports are written with it, so the bytes match
 * what the Kotlin plugin writes.
 */
export function prettyJson(value: JsonValue | undefined, indent = 4): string {
  const out: string[] = [];
  write(value ?? null, out, 0, indent);
  return out.join('');
}

function write(value: JsonValue, out: string[], depth: number, indent: number): void {
  if (value === null) out.push('null');
  else if (typeof value === 'boolean') out.push(value ? 'true' : 'false');
  else if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('JSON cannot hold NaN or infinity');
    out.push(String(value));
  } else if (typeof value === 'string') out.push(quoteJsonString(value));
  else if (Array.isArray(value)) {
    if (value.length === 0) {
      out.push('[]');
      return;
    }
    const pad = ' '.repeat(indent * (depth + 1));
    out.push('[\n');
    value.forEach((item, i) => {
      out.push(pad);
      write(item, out, depth + 1, indent);
      out.push(i < value.length - 1 ? ',\n' : '\n');
    });
    out.push(' '.repeat(indent * depth), ']');
  } else {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    if (entries.length === 0) {
      out.push('{}');
      return;
    }
    const pad = ' '.repeat(indent * (depth + 1));
    out.push('{\n');
    entries.forEach(([key, v], i) => {
      out.push(pad, quoteJsonString(key), ': ');
      write(v, out, depth + 1, indent);
      out.push(i < entries.length - 1 ? ',\n' : '\n');
    });
    out.push(' '.repeat(indent * depth), '}');
  }
}
