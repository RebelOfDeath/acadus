/**
 * Small helpers that give JavaScript strings the behaviour of the Kotlin functions the selectors use, so
 * a selector and a value are read the same in both IDEs (decision L9 covers formatted numbers; the same
 * reasoning applies to what a selector finds).
 */

const SEPARATOR = /^\p{Z}$/u;
const CONTROL_WHITESPACE = '\t\n\u000B\f\r\u001C\u001D\u001E\u001F';

/** Kotlin's `Char.isWhitespace()`: Unicode separators (no-break spaces too) and the ASCII control whitespace. */
function isKotlinWhitespace(ch: string): boolean {
  return CONTROL_WHITESPACE.includes(ch) || SEPARATOR.test(ch);
}

/** Kotlin's `String.trim()`: removes `Char.isWhitespace()` characters, which includes no-break spaces. */
export function kotlinTrim(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && isKotlinWhitespace(text.charAt(start))) start++;
  while (end > start && isKotlinWhitespace(text.charAt(end - 1))) end--;
  return text.slice(start, end);
}

/** Kotlin's `String.isBlank()`. */
export function kotlinIsBlank(text: string): boolean {
  return kotlinTrim(text).length === 0;
}

/** Kotlin's `String.toIntOrNull()`: an optional sign and decimal digits that fit a 32-bit integer. */
export function kotlinToIntOrNull(text: string): number | null {
  if (!/^[+-]?[0-9]+$/.test(text)) return null;
  const value = Number.parseInt(text, 10);
  return value >= -2147483648 && value <= 2147483647 ? value : null;
}

const NUMBER = '(?:[0-9]+\\.?[0-9]*(?:[eE][+-]?[0-9]+)?|\\.[0-9]+(?:[eE][+-]?[0-9]+)?)';
const HEX = '(?:0[xX](?:[0-9a-fA-F]+\\.?|[0-9a-fA-F]*\\.[0-9a-fA-F]+))[pP][+-]?[0-9]+';
const FLOAT = new RegExp(
  `^[\\x00-\\x20]*([+-]?)(NaN|Infinity|(?:(${HEX})|(${NUMBER}))[fFdD]?)[\\x00-\\x20]*$`,
);

function parseHexFloat(text: string): number {
  const match = /^0[xX]([0-9a-fA-F]*)\.?([0-9a-fA-F]*)[pP]([+-]?[0-9]+)$/.exec(text);
  if (!match) return Number.NaN;
  const [, whole = '', fraction = '', exponent = '0'] = match;
  const digits = (whole + fraction).replace(/^0+/, '') || '0';
  const mantissa = Number(BigInt(`0x${digits}`));
  return mantissa * 2 ** (Number.parseInt(exponent, 10) - 4 * fraction.length);
}

/**
 * Kotlin's `String.toDoubleOrNull()` on the JVM: surrounding characters up to U+0020, a sign, then `NaN`,
 * `Infinity`, a decimal with an optional exponent and an optional `f`, `F`, `d` or `D`, or a hexadecimal
 * float with a `p` exponent.
 */
export function kotlinToDoubleOrNull(text: string): number | null {
  const match = FLOAT.exec(text);
  if (!match) return null;
  const sign = match[1] === '-' ? -1 : 1;
  const body = match[2] ?? '';
  if (body === 'NaN') return Number.NaN;
  if (body === 'Infinity') return sign * Infinity;
  if (match[3] !== undefined) return sign * parseHexFloat(match[3]);
  return sign * Number.parseFloat(match[4] ?? '');
}

/** Kotlin's `String.equals(other, ignoreCase = true)`: per-character comparison of upper and lower case. */
export function kotlinEqualsIgnoreCase(a: string, b: string): boolean {
  if (a === b) return true;
  const left = Array.from(a);
  const right = Array.from(b);
  if (left.length !== right.length) return false;
  return left.every((ch, i) => {
    const other = right[i] ?? '';
    if (ch === other) return true;
    const upperA = singleChar(ch.toUpperCase(), ch);
    const upperB = singleChar(other.toUpperCase(), other);
    if (upperA === upperB) return true;
    return singleChar(upperA.toLowerCase(), upperA) === singleChar(upperB.toLowerCase(), upperB);
  });
}

/** A case mapping that Kotlin's `Char.uppercaseChar()` would also give: one character, else the input. */
function singleChar(mapped: string, original: string): string {
  return Array.from(mapped).length === 1 ? mapped : original;
}
