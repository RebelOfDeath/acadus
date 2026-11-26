import type { ExpCounts, ExperimentStatus, MetricStats } from '../model/experiments';
import type { JsonObject } from '../model/json';
import { primitiveText } from './jsonAccess';
import { countActive, countEnded, isDriverLost } from './ExperimentModels';

/**
 * How the Experiments view and the tools print numbers and states. Kotlin: `ExperimentFormat` in
 * `adapters/exp/ExperimentModels.kt`, and `ExperimentsPanel.summaryLine`. The numbers end up in the paper, so they
 * match Java's `BigDecimal` printing exactly (decision L9).
 */

interface Decimal {
  /** The unscaled digits, no sign, no leading zeros (`0` for zero). */
  digits: string;
  /** The value is `digits * 10^-scale`. */
  scale: number;
}

/** `new BigDecimal(value)` for a positive finite double: the exact binary value in decimal. */
function exactDecimal(value: number): Decimal {
  const buffer = new DataView(new ArrayBuffer(8));
  buffer.setFloat64(0, value);
  const bits = buffer.getBigUint64(0);
  const exponentBits = Number((bits >> 52n) & 0x7ffn);
  const fraction = bits & 0xfffffffffffffn;
  let mantissa = exponentBits === 0 ? fraction : fraction | (1n << 52n);
  let exponent = (exponentBits === 0 ? 1 : exponentBits) - 1075;
  // Reduce the factors of two, as Java does, so the scale is the smallest that holds the value.
  while (mantissa !== 0n && (mantissa & 1n) === 0n && exponent < 0) {
    mantissa >>= 1n;
    exponent += 1;
  }
  if (exponent >= 0) return { digits: (mantissa << BigInt(exponent)).toString(), scale: 0 };
  return { digits: (mantissa * 5n ** BigInt(-exponent)).toString(), scale: -exponent };
}

/** `BigDecimal.round(MathContext(precision))` with `RoundingMode.HALF_UP`, which is what `MathContext(4)` uses. */
function roundHalfUp(value: Decimal, precision: number): Decimal {
  if (value.digits.length <= precision) return value;
  const drop = value.digits.length - precision;
  let kept = BigInt(value.digits.slice(0, precision));
  const firstDropped = value.digits.charCodeAt(precision) - 48;
  if (firstDropped >= 5) kept += 1n;
  let scale = value.scale - drop;
  let digits = kept.toString();
  if (digits.length > precision) {
    // 9999.5 rounds to 10000, which has one digit too many: drop a zero.
    digits = digits.slice(0, precision);
    scale -= 1;
  }
  return { digits, scale };
}

/** `BigDecimal.stripTrailingZeros()` for a non-zero value. */
function stripTrailingZeros(value: Decimal): Decimal {
  let { digits, scale } = value;
  while (digits.length > 1 && digits.endsWith('0')) {
    digits = digits.slice(0, -1);
    scale -= 1;
  }
  return { digits, scale };
}

/** `BigDecimal.toPlainString()`. */
function toPlainString({ digits, scale }: Decimal): string {
  if (scale <= 0) return digits + '0'.repeat(-scale);
  if (digits.length > scale)
    return `${digits.slice(0, digits.length - scale)}.${digits.slice(digits.length - scale)}`;
  return `0.${'0'.repeat(scale - digits.length)}${digits}`;
}

/** `BigDecimal.toString()`: plain when the scale is not negative and the exponent is at least -6, else scientific (`1.2E-7`, `1E+10`). */
function toJavaString({ digits, scale }: Decimal): string {
  if (scale === 0) return digits;
  const adjusted = -scale + (digits.length - 1);
  if (scale > 0 && adjusted >= -6) return toPlainString({ digits, scale });
  let text = digits.charAt(0);
  if (digits.length > 1) text += `.${digits.slice(1)}`;
  if (adjusted !== 0) text += `E${adjusted > 0 ? '+' : ''}${adjusted}`;
  return text;
}

/**
 * A number to four significant digits without trailing zeros: `0.615`, `0.007071`, `12`, `1.2E-7`. Plain notation
 * when `precision - scale` is between -4 and 9, else Java's scientific notation. Empty for `null`, NaN and infinity.
 */
export function number(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '';
  if (value === 0) return '0';
  const negative = value < 0;
  const rounded = stripTrailingZeros(roundHalfUp(exactDecimal(Math.abs(value)), 4));
  const exponentBand = rounded.digits.length - rounded.scale;
  const text =
    exponentBand < -4 || exponentBand > 9 ? toJavaString(rounded) : toPlainString(rounded);
  return negative ? `-${text}` : text;
}

/** `0.615 ± 0.007071`, or just the mean for one run (the spread is not defined), or empty with no values. */
export function meanStd(stats: MetricStats | null | undefined): string {
  if (stats === null || stats === undefined || stats.n === 0 || stats.mean === null) return '';
  if (stats.std === null) return number(stats.mean);
  return `${number(stats.mean)} ± ${number(stats.std)}`;
}

/** `3/8` on a progress bar: runs that ended over runs planned. */
export function progress(counts: ExpCounts | null | undefined): string {
  return counts === null || counts === undefined ? '' : `${countEnded(counts)}/${counts.planned}`;
}

/** `2 failed, 1 cancelled` for the run problems of `counts`, or empty. */
export function problemText(counts: ExpCounts | null | undefined): string {
  if (counts === null || counts === undefined) return '';
  return [
    counts.failed > 0 ? `${counts.failed} failed` : undefined,
    counts.cancelled > 0 ? `${counts.cancelled} cancelled` : undefined,
    counts.lost > 0 ? `${counts.lost} lost` : undefined,
  ]
    .filter((part): part is string => part !== undefined)
    .join(', ');
}

/** `depth=2, lr=0.1` for a parameter object, in the order the object has them. */
export function params(value: JsonObject | null | undefined): string {
  if (value === null || value === undefined) return '';
  return Object.entries(value)
    .map(([key, item]) => `${key}=${primitiveText(item) ?? JSON.stringify(item)}`)
    .join(', ');
}

/** The line above the run table: state, progress, the driver, why it stopped, warnings. Kotlin: `ExperimentsPanel.summaryLine`. */
export function summaryLine(
  status: ExperimentStatus | null | undefined,
  statusError: string | null | undefined,
): string {
  if (status === null || status === undefined) return statusError ?? '';
  const parts = [`${status.state}: ${progress(status.counts)} runs ended`];
  const problems = problemText(status.counts);
  if (problems !== '') parts.push(problems);
  if (countActive(status.counts) > 0) parts.push(`${countActive(status.counts)} in progress`);
  if (status.driverAlive) parts.push(`driver alive (pid ${status.driverPid})`);
  if (isDriverLost(status)) parts.push('the driver died; its runs may still be going');
  else if (status.stopped !== null) parts.push(`stopped: ${status.stopped}`);
  if (status.target !== null) parts.push(`target ${status.target}`);
  const warning = status.warnings[0];
  if (warning !== undefined) parts.push(warning);
  return parts.join(', ');
}

/** Namespace-style access, as in Kotlin's `ExperimentFormat.number(...)`. */
export const ExperimentFormat = { number, meanStd, progress, problemText, params, summaryLine };
