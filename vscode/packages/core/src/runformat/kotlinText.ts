/**
 * Text helpers that follow Kotlin and Java rules where JavaScript's differ. The run format is defined by
 * the JVM behaviour (`String.trim`, `isBlank`, `toIntOrNull`), so these are written out.
 */

/**
 * Kotlin's `Char.isWhitespace`: Java whitespace (`\t \n \u000b \f \r`, `\u001c` to `\u001f`) and the Unicode
 * space separators, including the no-break space. JavaScript's `trim` differs (it includes U+FEFF and
 * leaves out `\u001c` to `\u001f`).
 */
export function isKotlinWhitespace(ch: string): boolean {
  const code = ch.charCodeAt(0);
  if (code >= 0x09 && code <= 0x0d) return true;
  if (code >= 0x1c && code <= 0x20) return true;
  if (code < 0x80) return false;
  return (
    code === 0x00a0 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000
  );
}

/** `String.trim()` of Kotlin. */
export function kotlinTrim(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && isKotlinWhitespace(text.charAt(start))) start++;
  while (end > start && isKotlinWhitespace(text.charAt(end - 1))) end--;
  return text.slice(start, end);
}

/** `String.isBlank()` of Kotlin. */
export function kotlinIsBlank(text: string): boolean {
  for (const ch of text) if (!isKotlinWhitespace(ch)) return false;
  return true;
}

/**
 * `String.toIntOrNull()` of Kotlin: an optional sign and ASCII digits whose value fits a 32-bit integer.
 * (Kotlin also accepts other Unicode digits; those are not valid in a manifest selector.)
 */
export function kotlinToIntOrNull(text: string): number | null {
  if (!/^[+-]?[0-9]+$/.test(text)) return null;
  const value = Number(text);
  return value >= -2147483648 && value <= 2147483647 ? value : null;
}

/** Kotlin's `String.lines()`: split at `\r\n`, `\n` or `\r`. */
export function kotlinLines(text: string): string[] {
  return text.split(/\r\n|\n|\r/);
}

function upperChar(ch: string): string {
  const upper = ch.toUpperCase();
  return upper.length === 1 ? upper : ch;
}

function lowerChar(ch: string): string {
  const lower = ch.toLowerCase();
  return lower.length === 1 ? lower : ch;
}

/**
 * `a.equals(b, ignoreCase = true)` of Kotlin: the strings have the same length and every pair of UTF-16 units is
 * equal, or equal after upper-casing, or equal after upper-casing and lower-casing. No full case folding:
 * `ß` and `SS` differ.
 */
export function kotlinEqualsIgnoreCase(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a.charAt(i);
    const y = b.charAt(i);
    if (x === y) continue;
    const ux = upperChar(x);
    const uy = upperChar(y);
    if (ux === uy || lowerChar(ux) === lowerChar(uy)) continue;
    return false;
  }
  return true;
}
