import { describe, expect, it } from 'vitest';
import { dollars, formatFixed, javaDoubleToString } from '../../src/kb';

describe('javaDoubleToString', () => {
  it('prints whole numbers with .0 and keeps short decimals', () => {
    expect(javaDoubleToString(5)).toBe('5.0');
    expect(javaDoubleToString(0.5)).toBe('0.5');
    expect(javaDoubleToString(12.25)).toBe('12.25');
    expect(javaDoubleToString(0)).toBe('0.0');
    expect(javaDoubleToString(-3)).toBe('-3.0');
    expect(javaDoubleToString(0.001)).toBe('0.001');
  });

  it('uses E notation outside 1e-3 to 1e7 as the JVM does', () => {
    expect(javaDoubleToString(1e7)).toBe('1.0E7');
    expect(javaDoubleToString(1.5e8)).toBe('1.5E8');
    expect(javaDoubleToString(0.0001)).toBe('1.0E-4');
    expect(javaDoubleToString(1.234e-5)).toBe('1.234E-5');
    expect(javaDoubleToString(9999999)).toBe('9999999.0');
  });
});

describe('formatFixed', () => {
  it('rounds half up on the shortest decimal digits, as Java does', () => {
    expect(formatFixed(1.005, 2)).toBe('1.01');
    expect(formatFixed(0.125, 2)).toBe('0.13');
    expect(formatFixed(0.0649, 2)).toBe('0.06');
    expect(formatFixed(0.75, 2)).toBe('0.75');
    expect(formatFixed(2, 2)).toBe('2.00');
    expect(formatFixed(0, 2)).toBe('0.00');
    expect(formatFixed(12345.678, 2)).toBe('12345.68');
    expect(formatFixed(0.995, 2)).toBe('1.00');
    expect(formatFixed(99.999, 2)).toBe('100.00');
    expect(formatFixed(1e21, 2)).toBe('1000000000000000000000.00');
    expect(formatFixed(1.5e-7, 2)).toBe('0.00');
    expect(formatFixed(-1.005, 2)).toBe('-1.01');
    expect(formatFixed(3.5, 0)).toBe('4');
  });

  it('formats dollars with a point separator', () => {
    expect(dollars(0.0649)).toBe('$0.06');
    expect(dollars(0.12)).toBe('$0.12');
    expect(dollars(5)).toBe('$5.00');
  });
});
