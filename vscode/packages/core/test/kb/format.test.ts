import { describe, expect, it } from 'vitest';
import { dollars, formatFixed } from '../../src/kb';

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
