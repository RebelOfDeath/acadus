/**
 * Java's `Double.toString`, for the places where Kotlin prints a YAML float (`2.0`, `1.0E-5`) in a problem message or an
 * environment variable. The value formats (`String.format`) are in `runformat/javaFormat.ts`.
 */

/** The shortest decimal digits of a finite, non-negative double: `value = 0.<digits> * 10^decExp`. */
function shortestDigits(abs: number): { digits: string; decExp: number } {
  if (abs === 0) return { digits: '0', decExp: 1 };
  const [mantissa = '0', exponent = '0'] = abs.toExponential().split('e');
  return { digits: mantissa.replace('.', ''), decExp: Number.parseInt(exponent, 10) + 1 };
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
