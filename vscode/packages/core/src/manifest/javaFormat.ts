/**
 * The part of Java's `String.format` that value formats reach, with the semantics of the JDK's
 * `Formatter` under `Locale.ROOT` for one `double` argument. Kotlin: the `String.format(Locale.ROOT, ...)`
 * calls of `JsonSelector.format`.
 *
 * Java rounds half up on the shortest decimal digits of the double (the digits `Double.toString`
 * prints), not on its exact binary value: `1.005` with `%.2f` is `1.01`, `0.125` is `0.13`. JavaScript's
 * `toFixed` rounds the exact binary value, so it cannot stand in. The digits here come from
 * `toExponential()`, which is the shortest round-trip form.
 *
 * Conversions covered: `f`, `e`, `E`, `g`, `G`, `a` (without a precision), `A`, `s`, `S`, `b`, `B`, `h`, `H`,
 * `n` and `%`. The conversions Java itself refuses for a double (`d`, `x`, `c`, date and time) are reported as
 * {@link JavaFormatError}, so the caller falls back to the raw text.
 */

/** Java threw (or would have) while formatting. The caller keeps the raw text. */
export class JavaFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JavaFormatError';
  }
}

const SPECIFIER = /%(\d+\$)?([-#+ 0,(<]*)?(\d+)?(\.\d+)?([tT])?([a-zA-Z%])/y;
const VALID_CONVERSIONS = 'bBhHsScCdoxXeEfgGaAtT%n';

interface Spec {
  index: string | undefined;
  flags: string;
  width: number;
  precision: number;
  conversion: string;
}

type Part = { fixed: string } | { spec: Spec };

function parseFormat(format: string): Part[] {
  const parts: Part[] = [];
  let i = 0;
  while (i < format.length) {
    const n = format.indexOf('%', i);
    if (n < 0) {
      parts.push({ fixed: format.slice(i) });
      break;
    }
    if (n > i) parts.push({ fixed: format.slice(i, n) });
    i = n + 1;
    if (i >= format.length) throw new JavaFormatError('Conversion = %');
    const c = format.charAt(i);
    if (VALID_CONVERSIONS.includes(c)) {
      parts.push({
        spec: { index: undefined, flags: '', width: -1, precision: -1, conversion: c },
      });
      i++;
      continue;
    }
    SPECIFIER.lastIndex = n;
    const m = SPECIFIER.exec(format);
    if (!m) throw new JavaFormatError(`Unknown format conversion ${c}`);
    const flags = m[2] ?? '';
    if (new Set(flags).size !== flags.length) throw new JavaFormatError('Duplicate flags');
    if (m[5] !== undefined) throw new JavaFormatError('Date and time conversions need a date');
    parts.push({
      spec: {
        index: m[1],
        flags,
        width: m[3] === undefined ? -1 : Number.parseInt(m[3], 10),
        precision: m[4] === undefined ? -1 : Number.parseInt(m[4].slice(1), 10),
        conversion: m[6] ?? '',
      },
    });
    i = SPECIFIER.lastIndex;
  }
  return parts;
}

/** The shortest decimal digits of a finite, non-negative double: `value = 0.<digits> * 10^decExp`. */
function shortestDigits(abs: number): { digits: string; decExp: number } {
  if (abs === 0) return { digits: '0', decExp: 1 };
  const [mantissa = '0', exponent = '0'] = abs.toExponential().split('e');
  return { digits: mantissa.replace('.', ''), decExp: Number.parseInt(exponent, 10) + 1 };
}

/** `value` rounded half up to `decimals` fraction digits, as a plain decimal string with that many digits. */
function fixedMagnitude(abs: number, decimals: number): string {
  const { digits, decExp } = shortestDigits(abs);
  const e = decExp - digits.length + decimals;
  let scaled: bigint;
  const d = BigInt(digits);
  if (e >= 0) {
    scaled = d * 10n ** BigInt(e);
  } else {
    const divisor = 10n ** BigInt(-e);
    scaled = d / divisor;
    if ((d % divisor) * 2n >= divisor) scaled += 1n;
  }
  let text = scaled.toString();
  if (decimals === 0) return text;
  if (text.length <= decimals) text = '0'.repeat(decimals - text.length + 1) + text;
  return `${text.slice(0, text.length - decimals)}.${text.slice(text.length - decimals)}`;
}

/** `abs` rounded half up to `significant` digits: the digits and the decimal exponent (`d.ddd * 10^exp`). */
function scientificDigits(abs: number, significant: number): { digits: string; exp: number } {
  if (abs === 0) return { digits: '0'.repeat(significant), exp: 0 };
  const { digits, decExp } = shortestDigits(abs);
  if (digits.length <= significant) {
    return { digits: digits.padEnd(significant, '0'), exp: decExp - 1 };
  }
  let kept = BigInt(digits.slice(0, significant));
  if (digits.charAt(significant) >= '5') kept += 1n;
  let text = kept.toString();
  let exp = decExp - 1;
  if (text.length > significant) {
    text = text.slice(0, significant);
    exp += 1;
  }
  return { digits: text, exp };
}

function scientificText(abs: number, precision: number, upper: boolean): string {
  const { digits, exp } = scientificDigits(abs, precision + 1);
  const mantissa = precision === 0 ? digits : `${digits.slice(0, 1)}.${digits.slice(1)}`;
  const sign = exp < 0 ? '-' : '+';
  const exponent = String(Math.abs(exp)).padStart(2, '0');
  const text = `${mantissa}e${sign}${exponent}`;
  return upper ? text.toUpperCase() : text;
}

function group(magnitude: string): string {
  const dot = magnitude.indexOf('.');
  const integer = dot < 0 ? magnitude : magnitude.slice(0, dot);
  const rest = dot < 0 ? '' : magnitude.slice(dot);
  let out = '';
  for (let i = 0; i < integer.length; i++) {
    if (i > 0 && (integer.length - i) % 3 === 0) out += ',';
    out += integer.charAt(i);
  }
  return out + rest;
}

function justify(text: string, spec: Spec): string {
  if (spec.width < 0 || text.length >= spec.width) return text;
  const pad = ' '.repeat(spec.width - text.length);
  return spec.flags.includes('-') ? text + pad : pad + text;
}

function badFlags(spec: Spec, ...flags: string[]): void {
  for (const flag of flags) {
    if (spec.flags.includes(flag))
      throw new JavaFormatError(`Flag ${flag} does not fit %${spec.conversion}`);
  }
}

function checkNumeric(spec: Spec): void {
  const left = spec.flags.includes('-');
  const zero = spec.flags.includes('0');
  if (spec.width === -1 && (left || zero))
    throw new JavaFormatError('Format specifier needs a width');
  if ((spec.flags.includes('+') && spec.flags.includes(' ')) || (left && zero)) {
    throw new JavaFormatError(`Illegal flags ${spec.flags}`);
  }
}

function formatFloat(value: number, spec: Spec): string {
  checkNumeric(spec);
  const c = spec.conversion;
  if (c === 'e' || c === 'E') badFlags(spec, ',');
  if (c === 'g' || c === 'G') badFlags(spec, '#');
  if (c === 'a' || c === 'A') {
    badFlags(spec, '(', ',', '0');
    if (spec.precision !== -1) throw new JavaFormatError('A precision for %a is not reproduced');
  }
  const upper = c === 'E' || c === 'G' || c === 'A';
  if (Number.isNaN(value)) return justify(upper ? 'NAN' : 'NaN', spec);
  const negative = value < 0 || Object.is(value, -0);
  const abs = Math.abs(value);
  const paren = spec.flags.includes('(');
  let prefix = '';
  if (!negative) {
    if (spec.flags.includes('+')) prefix = '+';
    else if (spec.flags.includes(' ')) prefix = ' ';
  } else {
    prefix = paren ? '(' : '-';
  }
  const suffix = negative && paren ? ')' : '';
  if (!Number.isFinite(abs)) {
    return justify(`${prefix}${upper ? 'INFINITY' : 'Infinity'}${suffix}`, spec);
  }
  let magnitude: string;
  if (c === 'f') {
    magnitude = fixedMagnitude(abs, spec.precision === -1 ? 6 : spec.precision);
    if (spec.flags.includes('#') && spec.precision === 0) magnitude += '.';
  } else if (c === 'a' || c === 'A') {
    magnitude = hexFloat(abs);
    if (upper) magnitude = magnitude.toUpperCase();
  } else if (c === 'e' || c === 'E') {
    magnitude = scientificText(abs, spec.precision === -1 ? 6 : spec.precision, upper);
    if (spec.flags.includes('#') && spec.precision === 0) {
      magnitude = magnitude.replace(/([eE])/, '.$1');
    }
  } else {
    let precision = spec.precision === -1 ? 6 : spec.precision;
    if (precision === 0) precision = 1;
    const rounded = abs === 0 ? { exp: 0 } : scientificDigits(abs, precision);
    if (rounded.exp >= -4 && rounded.exp < precision) {
      magnitude = fixedMagnitude(abs, precision - (rounded.exp + 1));
    } else {
      magnitude = scientificText(abs, precision - 1, upper);
    }
  }
  if (spec.flags.includes(',') && (c === 'f' || c === 'g' || c === 'G')) {
    // Grouping applies to the integer part of a plain decimal; a scientific g has none.
    if (!/e/i.test(magnitude)) magnitude = group(magnitude);
  }
  if (spec.flags.includes('0') && spec.width !== -1) {
    const target = spec.width - suffix.length;
    const missing = target - (prefix.length + magnitude.length);
    if (missing > 0) magnitude = '0'.repeat(missing) + magnitude;
  }
  return justify(prefix + magnitude + suffix, spec);
}

/** Java's `Double.toString`: shortest digits, `1.0E10` style outside 1e-3 to 1e7. */
export function javaDoubleToString(value: number): string {
  if (Number.isNaN(value)) return 'NaN';
  if (value === Infinity) return 'Infinity';
  if (value === -Infinity) return '-Infinity';
  if (value === 0) return Object.is(value, -0) ? '-0.0' : '0.0';
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  const { digits, decExp } = shortestDigits(abs);
  if (abs >= 1e-3 && abs < 1e7) {
    if (decExp <= 0) return `${sign}0.${'0'.repeat(-decExp)}${digits}`;
    if (decExp >= digits.length) return `${sign}${digits}${'0'.repeat(decExp - digits.length)}.0`;
    return `${sign}${digits.slice(0, decExp)}.${digits.slice(decExp)}`;
  }
  const fraction = digits.length > 1 ? digits.slice(1) : '0';
  return `${sign}${digits.slice(0, 1)}.${fraction}E${decExp - 1}`;
}

/** `Double.hashCode` of a double, in hex (the `%h` conversion). */
function doubleHashHex(value: number): string {
  const buffer = new DataView(new ArrayBuffer(8));
  if (Number.isNaN(value)) buffer.setBigUint64(0, 0x7ff8000000000000n);
  else buffer.setFloat64(0, value);
  const bits = buffer.getBigUint64(0);
  const hash = Number((bits ^ (bits >> 32n)) & 0xffffffffn);
  return hash.toString(16);
}

/** `Double.toHexString` of a finite, non-negative double. */
function hexFloat(abs: number): string {
  if (abs === 0) return '0x0.0p0';
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, abs);
  const bits = view.getBigUint64(0);
  const biased = Number((bits >> 52n) & 0x7ffn);
  const fraction =
    (bits & 0xfffffffffffffn).toString(16).padStart(13, '0').replace(/0+$/, '') || '0';
  return biased === 0 ? `0x0.${fraction}p-1022` : `0x1.${fraction}p${biased - 1023}`;
}

function formatGeneral(value: number, spec: Spec): string {
  const c = spec.conversion;
  const upper = c === 'S' || c === 'B' || c === 'H';
  let text: string;
  if (c === 's' || c === 'S') {
    badFlags(spec, '+', ' ', '0', ',', '(');
    text = javaDoubleToString(value);
  } else if (c === 'b' || c === 'B') {
    badFlags(spec, '+', ' ', '0', ',', '(', '#');
    text = 'true';
  } else {
    badFlags(spec, '+', ' ', '0', ',', '(', '#');
    text = doubleHashHex(value);
  }
  if (spec.flags.includes('#') && (c === 's' || c === 'S')) {
    throw new JavaFormatError('The # flag needs a Formattable argument');
  }
  if (spec.precision !== -1) text = text.slice(0, spec.precision);
  if (upper) text = text.toUpperCase();
  if (spec.width === -1 && spec.flags.includes('-'))
    throw new JavaFormatError('Format specifier needs a width');
  return justify(text, spec);
}

/**
 * `String.format(Locale.ROOT, format, value)`. Throws {@link JavaFormatError} where Java throws
 * (unknown conversion, `%d` on a double, a second conversion with one argument, bad flags), and for
 * the conversions that are not reproduced.
 */
export function javaFormatDouble(format: string, value: number): string {
  let out = '';
  let ordinary = -1;
  let last = -1;
  for (const part of parseFormat(format)) {
    if ('fixed' in part) {
      out += part.fixed;
      continue;
    }
    const spec = part.spec;
    const c = spec.conversion;
    if (c === '%') {
      badFlags(spec, '+', ' ', '0', ',', '(', '#');
      if (spec.precision !== -1) throw new JavaFormatError('Illegal precision');
      out += justify('%', spec);
      continue;
    }
    if (c === 'n') {
      if (spec.width !== -1 || spec.precision !== -1 || spec.flags.length > 0) {
        throw new JavaFormatError('%n takes no flags, width or precision');
      }
      out += '\n';
      continue;
    }
    // Java's argument selection with one argument: an ordinary specifier takes the next one, `n$` the
    // nth, and the `<` flag the one used last.
    if (spec.flags.includes('<')) {
      if (last < 0) throw new JavaFormatError('Format specifier needs a previous argument');
    } else if (spec.index === undefined) {
      ordinary++;
      last = ordinary;
      if (last > 0) throw new JavaFormatError('Format specifier needs another argument');
    } else {
      last = Number.parseInt(spec.index, 10) - 1;
      if (last > 0 || last < 0)
        throw new JavaFormatError('Format specifier needs another argument');
    }
    if ('feEgGaA'.includes(c)) out += formatFloat(value, spec);
    else if ('sSbBhH'.includes(c)) out += formatGeneral(value, spec);
    else throw new JavaFormatError(`Conversion ${c} does not take a double`);
  }
  return out;
}
