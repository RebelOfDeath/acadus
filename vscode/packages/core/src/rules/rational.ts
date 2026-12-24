/**
 * Exact numbers for text rules. Values are read as decimals and kept as fractions, so `0.1 + 0.2 == 0.3` holds,
 * `0.84 ~ 0.82 within 0.02` holds, and both IDEs give one answer. Kotlin: `engine/rules/Rational.kt`.
 */
export interface Rational {
  readonly num: bigint;
  /** Always positive. */
  readonly den: bigint;
}

/** More digits, or a larger exponent, than this is refused, so a bad value cannot make a check slow. */
const MAX_DIGITS = 400;

const DECIMAL = /^([+-]?)(?:([0-9]+)(?:\.([0-9]*))?|\.([0-9]+))(?:[eE]([+-]?[0-9]+))?$/;

function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b;
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
}

function make(num: bigint, den: bigint): Rational {
  const [n, d] = den < 0n ? [-num, -den] : [num, den];
  const divisor = gcd(n, d);
  return divisor > 1n ? { num: n / divisor, den: d / divisor } : { num: n, den: d };
}

/** The number a decimal text such as `-0.5` or `1.2e-3` says, or `undefined` when it is not one. */
export function parseRational(text: string): Rational | undefined {
  const match = DECIMAL.exec(text.trim());
  if (!match) return undefined;
  const fraction = match[3] ?? match[4] ?? '';
  const digits = `${match[2] ?? ''}${fraction}`;
  const exponentText = match[5] ?? '0';
  if (digits.length > MAX_DIGITS || exponentText.length > 5) return undefined;
  const exponent = Number(exponentText);
  if (Math.abs(exponent) > MAX_DIGITS) return undefined;
  const scale = exponent - fraction.length;
  const signed = match[1] === '-' ? -BigInt(digits) : BigInt(digits);
  return scale >= 0 ? make(signed * 10n ** BigInt(scale), 1n) : make(signed, 10n ** BigInt(-scale));
}

export const rational = {
  add: (a: Rational, b: Rational): Rational => make(a.num * b.den + b.num * a.den, a.den * b.den),
  subtract: (a: Rational, b: Rational): Rational =>
    make(a.num * b.den - b.num * a.den, a.den * b.den),
  multiply: (a: Rational, b: Rational): Rational => make(a.num * b.num, a.den * b.den),
  /** `b` must not be zero. */
  divide: (a: Rational, b: Rational): Rational => make(a.num * b.den, a.den * b.num),
  negate: (a: Rational): Rational => ({ num: -a.num, den: a.den }),
  abs: (a: Rational): Rational => (a.num < 0n ? { num: -a.num, den: a.den } : a),
  /** Negative, zero or positive, as `a` is below, equal to or above `b`. */
  compare: (a: Rational, b: Rational): number => {
    const left = a.num * b.den;
    const right = b.num * a.den;
    return left < right ? -1 : left > right ? 1 : 0;
  },
};
