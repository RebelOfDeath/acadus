/**
 * `Double.toString()` as the JVM prints it, for numbers that end up in command lines the Kotlin plugin
 * built (`--budget-usd 5.0`). Whole numbers keep `.0`; values below 1e-3 or from 1e7 use `E` notation.
 */
export function javaDoubleToString(value: number): string {
  if (Number.isNaN(value)) return 'NaN';
  if (!Number.isFinite(value)) return value > 0 ? 'Infinity' : '-Infinity';
  if (value === 0) return Object.is(value, -0) ? '-0.0' : '0.0';
  const abs = Math.abs(value);
  if (abs >= 1e-3 && abs < 1e7) {
    const text = String(value);
    return text.includes('.') ? text : `${text}.0`;
  }
  const [mantissa = '', exponent = '0'] = value.toExponential().split('e');
  const digits = mantissa.includes('.') ? mantissa : `${mantissa}.0`;
  return `${digits}E${Number(exponent)}`;
}

/**
 * `String.format(Locale.ROOT, "%.<decimals>f", value)` as Java prints it: the shortest decimal digits of
 * the double are rounded half up, so `1.005` gives `1.01` where `Number.prototype.toFixed` gives `1.00`.
 */
export function formatFixed(value: number, decimals: number): string {
  if (!Number.isFinite(value))
    return Number.isNaN(value) ? 'NaN' : value > 0 ? 'Infinity' : '-Infinity';
  const negative = value < 0 || Object.is(value, -0);
  const [mantissa = '0', exponent = '0'] = Math.abs(value).toExponential().split('e');
  const digits = mantissa.replace('.', '');
  // value = 0.<digits> * 10^pointAt, as a digit string with the decimal point `pointAt` places from the left.
  const pointAt = Number(exponent) + 1;
  let whole: string;
  let fraction: string;
  if (pointAt <= 0) {
    whole = '0';
    fraction = '0'.repeat(-pointAt) + digits;
  } else if (pointAt >= digits.length) {
    whole = digits + '0'.repeat(pointAt - digits.length);
    fraction = '';
  } else {
    whole = digits.slice(0, pointAt);
    fraction = digits.slice(pointAt);
  }
  const kept = fraction.slice(0, decimals).padEnd(decimals, '0');
  const roundUp = (fraction[decimals] ?? '0') >= '5';
  let scaled = BigInt(whole + kept);
  if (roundUp) scaled += 1n;
  let text = scaled.toString().padStart(decimals + 1, '0');
  if (decimals > 0) text = `${text.slice(0, -decimals)}.${text.slice(-decimals)}`;
  return negative ? `-${text}` : text;
}

/** `$%.2f` with a `.` separator whatever the locale, as the cost texts print it. */
export function dollars(value: number): string {
  return `$${formatFixed(value, 2)}`;
}
