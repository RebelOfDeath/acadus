/**
 * The part of Java's `String.format(Locale.ROOT, format, double)` that the value formats use, and
 * Kotlin's `String.toDoubleOrNull()`. JavaScript has neither, and the run format fixes the results:
 * Java rounds half up on the shortest decimal digits of the double (`1.005` with `%.2f` is `1.01`),
 * where `toFixed` rounds on the exact binary value.
 *
 * Wherever Java throws (an unknown conversion, `%d` on a double, a missing width, a second
 * conversion with one argument) this module throws a {@link JavaFormatError}, and the caller keeps the
 * raw text, as `JsonSelector.format` does.
 */

/** Java's `IllegalFormatException` family: the format cannot be applied to a double. */
export class JavaFormatError extends Error {}

// ---------------------------------------------------------------------------------------------
// Kotlin's toDoubleOrNull
// ---------------------------------------------------------------------------------------------

const HEX_DIGITS = '[0-9a-fA-F]+';
const HEX_STRING = `(?:0[xX]${HEX_DIGITS}\\.?|0[xX](?:${HEX_DIGITS})?\\.${HEX_DIGITS})`;
const NUMBER = `(?:[0-9]+\\.?[0-9]*(?:[eE][+-]?[0-9]+)?|\\.[0-9]+(?:[eE][+-]?[0-9]+)?|${HEX_STRING}[pP][+-]?[0-9]+)`;
// Kotlin screens the text with this expression and then calls `java.lang.Double.parseDouble`.
const FLOAT_TEXT = new RegExp(
  `^[\\u0000-\\u0020]*([+-]?)(NaN|Infinity|(${NUMBER})[fFdD]?)[\\u0000-\\u0020]*$`,
);

/** `text.toDoubleOrNull()` of Kotlin: whitespace up to U+0020, a sign, NaN, Infinity, a decimal with an optional suffix, or a hex float. */
export function kotlinToDoubleOrNull(text: string): number | null {
  const m = FLOAT_TEXT.exec(text);
  if (m === null) return null;
  const negative = m[1] === '-';
  const body = m[2] ?? '';
  let value: number;
  if (body === 'NaN') return Number.NaN;
  if (body === 'Infinity') value = Number.POSITIVE_INFINITY;
  else {
    const literal = (m[3] ?? '').trim();
    value = /^0[xX]/.test(literal) ? parseHexFloat(literal) : Number(literal);
  }
  return negative ? -value : value;
}

function parseHexFloat(literal: string): number {
  const match = /^0[xX]([0-9a-fA-F]*)\.?([0-9a-fA-F]*)[pP]([+-]?[0-9]+)$/.exec(literal);
  if (match === null) return Number.NaN;
  const whole = match[1] ?? '';
  const fraction = match[2] ?? '';
  const exponent = Number(match[3]) - 4 * fraction.length;
  const mantissa = BigInt(`0x${whole}${fraction}` === '0x' ? '0x0' : `0x${whole}${fraction}`);
  return Number(mantissa) * 2 ** exponent;
}

// ---------------------------------------------------------------------------------------------
// Java's Formatter for one double
// ---------------------------------------------------------------------------------------------

interface Digits {
  /** Significant digits without trailing zeros; `0` for zero. */
  digits: string;
  /** The value is `0.<digits> * 10^decExp`. */
  decExp: number;
}

/** The shortest digits that read back as `x` (positive and finite). */
function decompose(x: number): Digits {
  if (x === 0) return { digits: '0', decExp: 1 };
  const [mantissa = '', exponent = '0'] = x.toExponential().split('e');
  return { digits: mantissa.replace('.', ''), decExp: Number(exponent) + 1 };
}

/** Round half up so that `keep` leading digits remain (Java's `applyPrecision`). */
function roundDigits(d: Digits, keep: number): Digits {
  if (d.digits === '0' || keep >= d.digits.length) return d;
  if (keep < 0) return { digits: '0', decExp: 1 };
  if (keep === 0) {
    return (d.digits.charCodeAt(0) ?? 0) >= 53
      ? { digits: '1', decExp: d.decExp + 1 }
      : { digits: '0', decExp: 1 };
  }
  const head = d.digits.slice(0, keep);
  if (d.digits.charCodeAt(keep) < 53)
    return { digits: head.replace(/0+$/, '') || '0', decExp: d.decExp };
  const incremented = (BigInt(head) + 1n).toString();
  if (incremented.length > head.length) return { digits: '1', decExp: d.decExp + 1 };
  return { digits: incremented.replace(/0+$/, '') || '0', decExp: d.decExp };
}

/** `digits` as plain decimal text with exactly `prec` fraction digits (the digits already fit). */
function fixedText(d: Digits, prec: number): string {
  if (d.digits === '0') return prec > 0 ? `0.${'0'.repeat(prec)}` : '0';
  const integer = d.decExp <= 0 ? '0' : d.digits.slice(0, d.decExp).padEnd(d.decExp, '0');
  const fraction =
    d.decExp < 0
      ? '0'.repeat(-d.decExp) + d.digits
      : d.decExp === 0
        ? d.digits
        : d.digits.slice(d.decExp);
  const padded = fraction.padEnd(prec, '0').slice(0, prec);
  return prec > 0 ? `${integer}.${padded}` : integer;
}

function exponentText(exp: number, upper: boolean): string {
  const sign = exp < 0 ? '-' : '+';
  const magnitude = String(Math.abs(exp)).padStart(2, '0');
  return `${upper ? 'E' : 'e'}${sign}${magnitude}`;
}

function scientificText(d: Digits, prec: number, upper: boolean, alternate: boolean): string {
  const rounded = roundDigits(d, prec + 1);
  const zero = rounded.digits === '0';
  const digits = zero ? '0' : rounded.digits;
  const exp = zero ? 0 : rounded.decExp - 1;
  const first = digits.slice(0, 1);
  const rest = digits.slice(1).padEnd(prec, '0').slice(0, prec);
  const mantissa = prec > 0 ? `${first}.${rest}` : alternate ? `${first}.` : first;
  return mantissa + exponentText(exp, upper);
}

function groupDigits(integer: string): string {
  return integer.replace(/\B(?=(\d{3})+$)/g, ',');
}

/** Java's `Double.toString` (shortest digits). */
function javaDoubleToString(x: number): string {
  if (Number.isNaN(x)) return 'NaN';
  if (!Number.isFinite(x)) return x < 0 ? '-Infinity' : 'Infinity';
  const negative = x < 0 || Object.is(x, -0);
  const abs = Math.abs(x);
  const sign = negative ? '-' : '';
  if (abs === 0) return `${sign}0.0`;
  const d = decompose(abs);
  if (abs >= 1e-3 && abs < 1e7) {
    const text = fixedText(d, Math.max(1, d.digits.length - d.decExp));
    return sign + text;
  }
  const first = d.digits.slice(0, 1);
  const rest = d.digits.slice(1) || '0';
  return `${sign}${first}.${rest}E${d.decExp - 1}`;
}

/** `Double.toHexString` for a finite double, as `%a` without a precision writes it. */
function javaHexString(x: number): string {
  if (x === 0) return Object.is(x, -0) ? '-0x0.0p0' : '0x0.0p0';
  const negative = x < 0;
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, Math.abs(x));
  const bits = view.getBigUint64(0);
  const biased = Number((bits >> 52n) & 0x7ffn);
  const fraction =
    (bits & 0xfffffffffffffn).toString(16).padStart(13, '0').replace(/0+$/, '') || '0';
  const subnormal = biased === 0;
  const exp = subnormal ? -1022 : biased - 1023;
  return `${negative ? '-' : ''}0x${subnormal ? '0' : '1'}.${fraction}p${exp}`;
}

function doubleHashCode(x: number): number {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, Number.isNaN(x) ? Number.NaN : x);
  // Java canonicalises NaN (doubleToLongBits), the other values keep their bits.
  const high = view.getUint32(0);
  const low = view.getUint32(4);
  return (high ^ low) >>> 0;
}

interface Spec {
  argIndex: number | null;
  previous: boolean;
  flags: Set<string>;
  width: number;
  precision: number;
  conversion: string;
}

const FLAG_CHARS = '-#+ 0,(<';

function parseSpec(format: string, start: number): { spec: Spec; end: number } {
  let i = start + 1;
  let argIndex: number | null = null;
  const indexMatch = /^(\d+)\$/.exec(format.slice(i));
  if (indexMatch !== null) {
    argIndex = Number(indexMatch[1]);
    i += indexMatch[0].length;
    if (argIndex === 0) throw new JavaFormatError('Illegal argument index 0');
  }
  const flags = new Set<string>();
  while (i < format.length && FLAG_CHARS.includes(format.charAt(i))) {
    const flag = format.charAt(i);
    if (flags.has(flag)) throw new JavaFormatError(`Duplicate flag '${flag}'`);
    flags.add(flag);
    i++;
  }
  let width = -1;
  const widthMatch = /^[1-9][0-9]*/.exec(format.slice(i));
  if (widthMatch !== null) {
    width = Number(widthMatch[0]);
    i += widthMatch[0].length;
  }
  let precision = -1;
  if (format.charAt(i) === '.') {
    const precisionMatch = /^\.([0-9]+)/.exec(format.slice(i));
    if (precisionMatch === null) throw new JavaFormatError('Missing precision digits');
    precision = Number(precisionMatch[1]);
    i += precisionMatch[0].length;
  }
  if (i >= format.length) throw new JavaFormatError('Conversion missing at the end of the format');
  const conversion = format.charAt(i);
  if (!/[a-zA-Z%]/.test(conversion))
    throw new JavaFormatError(`Unknown conversion '${conversion}'`);
  return {
    spec: {
      argIndex,
      previous: flags.has('<'),
      flags,
      width,
      precision,
      conversion,
    },
    end: i + 1,
  };
}

function checkBadFlags(flags: Set<string>, ...bad: string[]): void {
  for (const flag of bad)
    if (flags.has(flag)) throw new JavaFormatError(`Flag '${flag}' not allowed`);
}

function checkNumeric(spec: Spec): void {
  const { flags, width } = spec;
  if (width === -1 && (flags.has('-') || flags.has('0')))
    throw new JavaFormatError('Format width missing');
  if ((flags.has('+') && flags.has(' ')) || (flags.has('-') && flags.has('0'))) {
    throw new JavaFormatError('Illegal flag combination');
  }
}

function justify(text: string, spec: Spec): string {
  if (spec.width === -1 || text.length >= spec.width) return text;
  const pad = ' '.repeat(spec.width - text.length);
  return spec.flags.has('-') ? text + pad : pad + text;
}

function formatFloat(spec: Spec, value: number): string {
  checkNumeric(spec);
  const { flags, conversion } = spec;
  const upper = conversion === 'E' || conversion === 'G' || conversion === 'A';
  const kind = conversion.toLowerCase();
  if (kind === 'a') checkBadFlags(flags, '(', ',');
  else if (kind === 'e') checkBadFlags(flags, ',');
  else if (kind === 'g') checkBadFlags(flags, '#');
  if (kind === 'a' && spec.precision !== -1) {
    throw new JavaFormatError('A precision with %a is not supported by this port');
  }
  if (Number.isNaN(value)) return justify(upper ? 'NAN' : 'NaN', spec);

  const negative = value < 0 || Object.is(value, -0);
  const abs = Math.abs(value);
  let sign = '';
  if (negative) sign = flags.has('(') ? '(' : '-';
  else if (flags.has('+')) sign = '+';
  else if (flags.has(' ')) sign = ' ';
  const trailing = negative && flags.has('(') ? ')' : '';

  let body: string;
  let zeroPad = true;
  if (!Number.isFinite(abs)) {
    body = upper ? 'INFINITY' : 'Infinity';
    zeroPad = false;
  } else if (kind === 'a') {
    body = javaHexString(abs).replace(/^-/, '');
    if (upper) body = body.toUpperCase();
  } else {
    const d = decompose(abs);
    const alternate = flags.has('#');
    if (kind === 'f') {
      const prec = spec.precision === -1 ? 6 : spec.precision;
      body = fixedText(roundDigits(d, d.decExp + prec), prec);
      if (alternate && prec === 0) body += '.';
      if (flags.has(',')) {
        const [integer = '', fraction] = body.split('.');
        body =
          groupDigits(integer) +
          (fraction === undefined ? (body.endsWith('.') ? '.' : '') : `.${fraction}`);
      }
    } else if (kind === 'e') {
      const prec = spec.precision === -1 ? 6 : spec.precision;
      body = scientificText(d, prec, upper, alternate);
    } else {
      // %g: round to `prec` significant digits, then pick fixed or scientific notation.
      const prec = spec.precision === -1 ? 6 : spec.precision === 0 ? 1 : spec.precision;
      const rounded = abs === 0 ? d : roundDigits(d, prec);
      const exp10 = abs === 0 ? 0 : rounded.decExp - 1;
      if (abs !== 0 && (exp10 < -4 || exp10 >= prec)) {
        body = scientificText(d, prec - 1, upper, false);
      } else {
        body = fixedText(rounded, Math.max(0, prec - (exp10 + 1)));
        if (flags.has(',')) {
          const [integer = '', fraction] = body.split('.');
          body = groupDigits(integer) + (fraction === undefined ? '' : `.${fraction}`);
        }
      }
    }
  }

  let text = sign + body + trailing;
  if (zeroPad && flags.has('0') && spec.width !== -1) {
    // Zeros go between the sign and the digits, up to the width (the trailing parenthesis counts).
    const missing = spec.width - text.length;
    if (missing > 0) text = sign + '0'.repeat(missing) + body + trailing;
  }
  return justify(text, spec);
}

function formatGeneral(spec: Spec, value: number): string {
  const { flags, conversion } = spec;
  const upper = conversion === conversion.toUpperCase();
  if (
    (conversion === 'b' || conversion === 'B' || conversion === 'h' || conversion === 'H') &&
    flags.has('#')
  ) {
    throw new JavaFormatError('Flag # not allowed');
  }
  if (spec.width === -1 && flags.has('-')) throw new JavaFormatError('Format width missing');
  checkBadFlags(flags, '+', ' ', '0', ',', '(');
  let text: string;
  const kind = conversion.toLowerCase();
  if (kind === 's') {
    if (flags.has('#')) throw new JavaFormatError('Flag # not allowed');
    text = javaDoubleToString(value);
  } else if (kind === 'b') text = 'true';
  else text = doubleHashCode(value).toString(16);
  if (spec.precision !== -1 && spec.precision < text.length) text = text.slice(0, spec.precision);
  if (upper) text = text.toUpperCase();
  return justify(text, spec);
}

/**
 * `String.format(Locale.ROOT, format, value)` for one double argument. Supports the conversions a double
 * allows in Java (`f e E g G a A s S b B h H n %`); every other conversion, and every format Java rejects,
 * throws a {@link JavaFormatError}.
 */
export function javaFormatDouble(format: string, value: number): string {
  let out = '';
  let i = 0;
  let nextOrdinary = 1;
  let lastArg = 0;
  while (i < format.length) {
    const percent = format.indexOf('%', i);
    if (percent < 0) {
      out += format.slice(i);
      break;
    }
    out += format.slice(i, percent);
    const { spec, end } = parseSpec(format, percent);
    i = end;
    const c = spec.conversion;
    if (c === 'n') {
      if (spec.width !== -1 || spec.precision !== -1 || spec.flags.size > 0) {
        throw new JavaFormatError('Illegal flags, width or precision for %n');
      }
      out += '\n';
      continue;
    }
    if (c === '%') {
      if (spec.precision !== -1) throw new JavaFormatError('Precision with %%');
      for (const flag of spec.flags) if (flag !== '-') throw new JavaFormatError('Flag with %%');
      if (spec.flags.has('-') && spec.width === -1)
        throw new JavaFormatError('Format width missing');
      out += justify('%', spec);
      continue;
    }
    let argument: number;
    if (spec.previous) argument = lastArg;
    else if (spec.argIndex !== null) argument = spec.argIndex;
    else argument = nextOrdinary++;
    if (argument !== 1)
      throw new JavaFormatError('Format specifier needs an argument that was not given');
    lastArg = argument;
    if ('feEgGaA'.includes(c)) out += formatFloat(spec, value);
    else if ('sSbBhH'.includes(c)) out += formatGeneral(spec, value);
    else throw new JavaFormatError(`Conversion '${c}' does not take a double`);
  }
  return out;
}
