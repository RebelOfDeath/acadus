import { describe, expect, it } from 'vitest';
import {
  extractCsv,
  extractJson,
  formatValue,
  formatValueStrict,
  JavaFormatError,
  javaFormatDouble,
  kotlinToDoubleOrNull,
  UnsupportedFormatError,
} from '../../src/runformat';

describe('JSON selector (PRV-20)', () => {
  it('testJsonSelectorExtract', () => {
    expect(extractJson('{"accuracy": 0.924}', '$.accuracy')).toBe('0.924');
    expect(extractJson('{"a": {"b": "hello"}}', '$.a.b')).toBe('hello');
    expect(extractJson('{"items": [42, 43]}', '$.items[0]')).toBe('42');
    expect(extractJson('{"accuracy": 0.924}', '$.missing')).toBeNull();
  });

  it('testJsonSelectorExtractAcceptsJsonPrefix', () => {
    expect(extractJson('{"accuracy": 0.924}', 'json:.accuracy')).toBe('0.924');
    expect(extractJson('{"a": {"b": "hello"}}', 'json:.a.b')).toBe('hello');
    expect(extractJson('{"items": [42, 43]}', 'json:.items[0]')).toBe('42');
  });

  it('keeps number literals and key order as the file wrote them', () => {
    expect(extractJson('{"x": 0.50}', '$.x')).toBe('0.50');
    expect(extractJson('{"x": 1E3}', '$.x')).toBe('1E3');
    expect(extractJson('{"x": 12345678901234567890}', '$.x')).toBe('12345678901234567890');
    expect(extractJson('{"r": {"b": 1, "10": 2, "2": 3}}', '$.r')).toBe('{"b":1,"10":2,"2":3}');
    expect(extractJson('{"a": 1, "a": 2, "b": 0}', '$')).toBe('{"a":2,"b":0}');
  });

  it('writes control characters of a selected object as Kotlin does', () => {
    expect(extractJson('{"s": "a\\u0001b\\tc\\fd\\u007f"}', '$')).toBe(
      '{"s":"a\\u0001b\\tc\\fd\u007f"}',
    );
  });

  it('returns nothing for text that is not JSON, a bad selector, or a path that does not exist', () => {
    for (const [content, selector] of [
      ['not json', '$.a'],
      ['', '$'],
      ['{"a": 1}', 'a.b'],
      ['{"a": 1}', '$..a'],
      ['{"a": 1}', '$.a.'],
      ['{"a": [1]}', '$.a[x]'],
      ['{"a": [1]}', '$.a[0'],
      ['{"a": [1, 2]}', '$.a[-1]'],
      ['{"a": [1]}', '$.a[3]'],
      ['[1]', '$.a'],
      ['{"a": 1}', '$[0]'],
      ['{"a": 1} trailing', '$.a'],
      ['{"a": 1,}', '$.a'],
      ['﻿{"a": 1}', '$.a'],
    ] as const) {
      expect(extractJson(content, selector), `${content} ${selector}`).toBeNull();
    }
  });

  it('reads an index with a sign, a trimmed selector, and a root selector', () => {
    expect(extractJson('{"a": [1, 2]}', '$.a[+1]')).toBe('2');
    expect(extractJson('{"a": 1}', '  $.a  ')).toBe('1');
    expect(extractJson('[1,2]', '$')).toBe('[1,2]');
    expect(extractJson('"text"', '$')).toBe('text');
    expect(extractJson('null', '$')).toBe('null');
    expect(extractJson('{"é": "ü\\u00e9"}', '$.é')).toBe('üé');
    expect(extractJson('{"a b": 1}', '$.a b')).toBe('1');
  });

  it('survives very deep nesting without crashing the host', () => {
    const deep = `${'['.repeat(500)}1${']'.repeat(500)}`;
    expect(extractJson(deep, '$[0][0]')).not.toBeNull();
  });
});

describe('CSV selector (PRV-21)', () => {
  it('reads cells by column name or index and row index or last', () => {
    const csv = 'epoch,acc\n1,0.5\n2,0.75\n';
    expect(extractCsv(csv, 'csv:col=acc,row=last')).toBe('0.75');
    expect(extractCsv(csv, 'csv:col=acc,row=0')).toBe('0.5');
    expect(extractCsv(csv, 'csv:col=1,row=1')).toBe('0.75');
    expect(extractCsv(csv, 'csv:col=ACC,row=LAST')).toBe('0.75');
    expect(extractCsv(csv, 'csv:row=0,col=acc')).toBe('0.5');
  });

  it('splits lines at CRLF, LF or CR and drops blank lines', () => {
    expect(extractCsv('epoch,acc\r\n1,0.5\r\n2,0.75\r\n', 'csv:col=acc,row=last')).toBe('0.75');
    expect(extractCsv('epoch,acc\r1,0.5\r2,0.75\r', 'csv:col=acc,row=last')).toBe('0.75');
    expect(extractCsv('epoch,acc\n\n1,0.5\n   \n2,0.75\n\n', 'csv:col=acc,row=last')).toBe('0.75');
  });

  it('handles quotes the way the plugin does: commas inside, quotes dropped', () => {
    expect(extractCsv('name,score\n"a,b",3\n', 'csv:col=name,row=0')).toBe('a,b');
    expect(extractCsv('name,score\n"x ""y"" z",3\n', 'csv:col=name,row=0')).toBe('x y z');
  });

  it('trims with the Kotlin whitespace, including the no-break space', () => {
    expect(extractCsv('a\n 5 \n', 'csv:col=a,row=0')).toBe('5');
    expect(extractCsv('a,b\n 1 ,  2  \n', 'csv:col=b,row=0')).toBe('2');
  });

  it('compares header names per character, not with full case folding', () => {
    expect(extractCsv('größe,wert\n1,2\n', 'csv:col=GRÖSSE,row=0')).toBeNull();
    expect(extractCsv('größe,wert\n1,2\n', 'csv:col=GRÖßE,row=0')).toBe('1');
    expect(extractCsv('Épsilon\n1\n', 'csv:col=épsilon,row=0')).toBe('1');
  });

  it('finds nothing for a missing column, row, header-only file, empty file, or a selector without a part', () => {
    expect(extractCsv('a,b\n', 'csv:col=a,row=last')).toBeNull();
    expect(extractCsv('', 'csv:col=a,row=last')).toBeNull();
    expect(extractCsv('a,b\n1,2\n', 'csv:col=c,row=0')).toBeNull();
    expect(extractCsv('a,b\n1,2\n', 'csv:col=5,row=0')).toBeNull();
    expect(extractCsv('a,b\n1,2\n', 'csv:col=-1,row=0')).toBeNull();
    expect(extractCsv('a,b\n1,2\n', 'csv:col=a,row=4')).toBeNull();
    expect(extractCsv('a,b\n1,2\n', 'csv:col=a,row=-1')).toBeNull();
    expect(extractCsv('a,b\n1\n', 'csv:col=b,row=0')).toBeNull();
    expect(extractCsv('a,b\n1,2\n', 'csv:col=a')).toBeNull();
    expect(extractCsv('a,b\n1,2\n', 'csv:')).toBeNull();
  });
});

describe('kotlin toDoubleOrNull', () => {
  it('reads what Kotlin reads', () => {
    expect(kotlinToDoubleOrNull('2.5')).toBe(2.5);
    expect(kotlinToDoubleOrNull('  2.5  ')).toBe(2.5);
    expect(kotlinToDoubleOrNull('1.5f')).toBe(1.5);
    expect(kotlinToDoubleOrNull('1.5D')).toBe(1.5);
    expect(kotlinToDoubleOrNull('1.')).toBe(1);
    expect(kotlinToDoubleOrNull('.5')).toBe(0.5);
    expect(kotlinToDoubleOrNull('+1e3')).toBe(1000);
    expect(kotlinToDoubleOrNull('-0')).toBe(-0);
    expect(kotlinToDoubleOrNull('0x1p3')).toBe(8);
    expect(kotlinToDoubleOrNull('0x1.8p1')).toBe(3);
    expect(kotlinToDoubleOrNull('NaN')).toBeNaN();
    expect(kotlinToDoubleOrNull('-Infinity')).toBe(-Infinity);
    expect(kotlinToDoubleOrNull('1e400')).toBe(Infinity);
  });

  it('refuses what Kotlin refuses', () => {
    for (const text of [
      '',
      ' ',
      'abc',
      '1e',
      '1,5',
      '0x1',
      'infinity',
      'nan',
      '1 2',
      '+-1',
      ' 2.5',
      '١٢',
    ]) {
      expect(kotlinToDoubleOrNull(text), text).toBeNull();
    }
  });
});

describe('Java formatter for one double (RUN-16)', () => {
  const f = javaFormatDouble;

  it('rounds half up on the shortest digits, not the binary value', () => {
    expect(f('%.2f', 1.005)).toBe('1.01');
    expect(f('%.2f', 0.125)).toBe('0.13');
    expect(f('%.0f', 2.5)).toBe('3');
    expect(f('%.0f', 0.5)).toBe('1');
    expect(f('%.0f', 0.4)).toBe('0');
    expect(f('%.2f', -0.001)).toBe('-0.00');
    expect(f('%.3f', 0.0005)).toBe('0.001');
    expect(f('%.3f', 2.5e-4)).toBe('0.000');
    expect(f('%.1f', 0.05)).toBe('0.1');
    expect(f('%.2f', 9.995)).toBe('10.00');
    expect(f('%.1f', 99.95)).toBe('100.0');
    expect(f('%.2f', 0.999)).toBe('1.00');
    expect(f('%.20f', 0.1)).toBe('0.10000000000000000000');
    expect(f('%f', 2.5)).toBe('2.500000');
    expect(f('%.2f', 1e21)).toBe('1000000000000000000000.00');
    expect(f('%.3f', 5e-324)).toBe('0.000');
    expect(f('%.2f', -0)).toBe('-0.00');
  });

  it('applies flags, width and grouping', () => {
    expect(f('%8.2f', 3.14159)).toBe('    3.14');
    expect(f('%-8.2f|', 3.14159)).toBe('3.14    |');
    expect(f('%08.3f', 3.14159)).toBe('0003.142');
    expect(f('%08.3f', -3.14159)).toBe('-003.142');
    expect(f('%+.2f', 3.14159)).toBe('+3.14');
    expect(f('% .2f', 3.14159)).toBe(' 3.14');
    expect(f('%,.2f', 1234567.891)).toBe('1,234,567.89');
    expect(f('%,.0f', 999)).toBe('999');
    expect(f('%(.1f', -5.5)).toBe('(5.5)');
    expect(f('%(8.1f', -5.5)).toBe('   (5.5)');
    expect(f('%(08.1f', -5.5)).toBe('(0005.5)');
    expect(f('%.1f%%', 87.654)).toBe('87.7%');
    expect(f('acc=%.1f units', 2.5)).toBe('acc=2.5 units');
    expect(f('%5%', 1)).toBe('    %');
    expect(f('%-5%|', 1)).toBe('%    |');
  });

  it('writes NaN and infinities like Java', () => {
    expect(f('%.2f', Number.NaN)).toBe('NaN');
    expect(f('%.2f', Infinity)).toBe('Infinity');
    expect(f('%.2f', -Infinity)).toBe('-Infinity');
    expect(f('%+.2f', Infinity)).toBe('+Infinity');
    expect(f('%(.2f', -Infinity)).toBe('(Infinity)');
    expect(f('%10.2f', Infinity)).toBe('  Infinity');
    expect(f('%010.2f', Infinity)).toBe('  Infinity');
  });

  it('formats the other conversions a double allows, for the shown value', () => {
    expect(f('%e', 2.5)).toBe('2.500000e+00');
    expect(f('%E', 12345.678)).toBe('1.234568E+04');
    expect(f('%.2e', 0.000123)).toBe('1.23e-04');
    expect(f('%.0e', 9.5)).toBe('1e+01');
    expect(f('%e', 0)).toBe('0.000000e+00');
    expect(f('%e', 1e100)).toBe('1.000000e+100');
    expect(f('%g', 2.5)).toBe('2.50000');
    expect(f('%g', 0.0001)).toBe('0.000100000');
    expect(f('%g', 0.00001)).toBe('1.00000e-05');
    expect(f('%g', 1234567)).toBe('1.23457e+06');
    expect(f('%.3g', 100)).toBe('100');
    expect(f('%g', 0)).toBe('0.00000');
    expect(f('%s', 2.5)).toBe('2.5');
    expect(f('%s', 1e7)).toBe('1.0E7');
    expect(f('%s', 0.001)).toBe('0.001');
    expect(f('%s', 0.0001)).toBe('1.0E-4');
    expect(f('%S', 100)).toBe('100.0');
    expect(f('%b', 2.5)).toBe('true');
    expect(f('%h', 1)).toBe('3ff00000');
    expect(f('%a', 2.5)).toBe('0x1.4p1');
    expect(f('%a', 1)).toBe('0x1.0p0');
    expect(f('%a', 0)).toBe('0x0.0p0');
    expect(f('x%ny', 1)).toBe('x\ny');
    expect(f('%1$.1f %<.2f', 2.5)).toBe('2.5 2.50');
  });

  it('throws where Java throws', () => {
    for (const format of [
      '%d',
      '%x',
      '%o',
      '%c',
      '%q',
      '%',
      '%-f',
      '%0f',
      '%.f',
      '%-8f%',
      '%.1f/%.2f',
      '%2$.1f',
      '%<f',
      '%tY',
      '%TH',
      '%--8f',
      '%+ f',
      '%-08f',
      '%#s',
      '%,e',
      '%#g',
      '%(a',
      '%5n',
      '%.2n',
      '%.1%',
      '%+%',
      '%0$f',
      '%.-1f',
      '%08s',
      '%.2a',
    ]) {
      expect(() => f(format, 2.5), format).toThrow(JavaFormatError);
    }
  });
});

describe('value formats (RUN-16)', () => {
  it('testJsonSelectorFormat', () => {
    expect(formatValue('0.924', '.2%')).toBe('92.40%');
    expect(formatValue('0.9385', '.2%')).toBe('93.85%');
    expect(formatValue('0.924', '.3f')).toBe('0.924');
    expect(formatValue('hello', '.2%')).toBe('hello');
  });

  it('testJsonSelectorPrintfFormat', () => {
    expect(formatValue('0.92417', '%.4f')).toBe('0.9242');
    expect(formatValue('92.4', '%.1f%%')).toBe('92.4%');
  });

  it('testFormattingIgnoresTheDefaultLocale', () => {
    expect(formatValue('2.5', '.1f')).toBe('2.5');
    expect(formatValue('1234.5', '%,.2f')).toBe('1,234.50');
    // 0.8765 * 100 is 87.64999999999999 as a double.
    expect(formatValue('0.8765', '.1%')).toBe('87.6%');
    expect(formatValue('87.654', '%.1f%%')).toBe('87.7%');
    expect(formatValueStrict('3.14159', '%.2f')).toBe('3.14');
  });

  it('testFormatsOutsideTheFixedSetAreRefusedWhenHashedAndStillShown', () => {
    for (const format of [
      '%e',
      '%.3g',
      '%s',
      '%b',
      '%a',
      '%n',
      '%#.2f',
      '%#x',
      '%1$.2f',
      '%<f',
      '%tY',
      '%TH',
      'x %.1f %S',
    ]) {
      expect(() => formatValueStrict('2.5', format), format).toThrow(UnsupportedFormatError);
    }
    // Shown values keep working for any Java conversion, in the root locale.
    expect(formatValue('2.5', '%e')).toBe('2.500000e+00');
    // Text that is not a number is never formatted, so the conversion does not matter.
    expect(formatValueStrict('n/a', '%e')).toBe('n/a');
    expect(formatValueStrict('2.5', null)).toBe('2.5');
  });

  it('keeps the raw text wherever Java throws', () => {
    for (const format of ['%d', '%x', '%q', '%', '%-f', '%.f', '%.1f/%.2f']) {
      expect(formatValue('12', format), format).toBe('12');
    }
  });

  it('reads the precision of a short format the way the plugin does', () => {
    expect(formatValue('0.87654', 'f')).toBe('0.88');
    expect(formatValue('3.14159', '4f')).toBe('3.1416');
    expect(formatValue('3.14159', 'abcf')).toBe('3.14');
    expect(formatValue('0.8765', '0%')).toBe('88%');
    expect(formatValue('0.8765', 'x%')).toBe('87.65%');
    expect(formatValue('2.5', '0.00')).toBe('0.00');
    expect(formatValue('0.5', '+3f')).toBe('0.500');
  });
});
