import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fixturePath } from '@acadus/test-fixtures';
import { javaDoubleToString } from '../../src/manifest';
import { JavaFormatError, javaFormatDouble, kotlinToDoubleOrNull } from '../../src/runformat';

interface OracleCase {
  f: string;
  v: string;
  o: string | null;
}

const oracle = JSON.parse(
  readFileSync(fixturePath('java-format', 'oracle.json'), 'utf8'),
) as OracleCase[];

describe('javaFormatDouble against String.format(Locale.ROOT) of OpenJDK 26', () => {
  it('has a useful number of cases', () => {
    expect(oracle.length).toBeGreaterThan(2000);
  });

  it('gives the same text, and throws where Java throws', () => {
    const mismatches: string[] = [];
    for (const c of oracle) {
      let out: string | null;
      try {
        out = javaFormatDouble(c.f, kotlinToDoubleOrNull(c.v) as number);
      } catch (error) {
        if (!(error instanceof JavaFormatError)) throw error;
        out = null;
      }
      if (out !== c.o) {
        mismatches.push(
          `${c.f} of ${c.v}: java ${JSON.stringify(c.o)}, port ${JSON.stringify(out)}`,
        );
      }
    }
    expect(mismatches).toEqual([]);
  });
});

describe('javaFormatDouble', () => {
  it('rounds half up on the shortest decimal digits, not on the binary value', () => {
    expect(javaFormatDouble('%.2f', 1.005)).toBe('1.01');
    expect(javaFormatDouble('%.2f', 0.125)).toBe('0.13');
    expect(javaFormatDouble('%.0f', 2.5)).toBe('3');
    expect(javaFormatDouble('%.2f', -0.001)).toBe('-0.00');
    expect(javaFormatDouble('%.1f', 0.05)).toBe('0.1');
  });

  it('uses the sign of zero, as Java does', () => {
    expect(javaFormatDouble('%.1f', -0)).toBe('-0.0');
  });

  it('refuses what Java refuses', () => {
    for (const format of [
      '%d',
      '%x',
      '%c',
      '%tY',
      '%',
      '%q',
      '%.f',
      '%-f',
      '%1$f%2$f',
      '%.1f %.1f',
    ]) {
      expect(() => javaFormatDouble(format, 2.5), format).toThrow(JavaFormatError);
    }
  });

  it('supports argument indexes that name the one argument', () => {
    expect(javaFormatDouble('%1$.1f and %1$.2f', 2.5)).toBe('2.5 and 2.50');
    expect(javaFormatDouble('%.1f then %<.3f', 2.5)).toBe('2.5 then 2.500');
  });
});

describe('javaDoubleToString', () => {
  it('prints what Double.toString prints', () => {
    const cases: [number, string][] = [
      [2, '2.0'],
      [0.1, '0.1'],
      [1e7, '1.0E7'],
      [12345678.9, '1.23456789E7'],
      [0.001, '0.001'],
      [1e-4, '1.0E-4'],
      [1e-5, '1.0E-5'],
      [-1.5, '-1.5'],
      [0, '0.0'],
      [-0, '-0.0'],
      [123456.789, '123456.789'],
      [Number.NaN, 'NaN'],
      [Infinity, 'Infinity'],
      [-Infinity, '-Infinity'],
    ];
    for (const [value, text] of cases) expect(javaDoubleToString(value), String(value)).toBe(text);
  });
});
