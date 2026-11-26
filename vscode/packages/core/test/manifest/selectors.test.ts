import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fixturePath } from '@acadus/test-fixtures';
import {
  extractCsv,
  extractJson,
  extractValue,
  formatValue,
  formatValueStrict,
  UnsupportedFormatError,
} from '../../src/runformat';

interface ValueCase {
  name: string;
  content: string;
  selector: string;
  format: string | null;
  extracted: string | null;
  expected: string | null;
  unsupported?: boolean;
}

const cases = (
  JSON.parse(readFileSync(fixturePath('acadus-exp-run-format', 'values.json'), 'utf8')) as {
    cases: ValueCase[];
  }
).cases;

/**
 * The selectors and the value formats are C1's (`runformat/`). These cases are C2's check of them: PRV-20 to PRV-22.
 */
describe('acadus-exp selector and format cases (values.json)', () => {
  it('has the expected number of cases', () => {
    expect(cases.length).toBe(103);
  });

  for (const c of cases) {
    it(c.name, () => {
      const extracted = extractValue(c.content, c.selector);
      expect(extracted).toBe(c.extracted);
      if (c.unsupported) {
        expect(() => formatValueStrict(extracted ?? '', c.format)).toThrow(UnsupportedFormatError);
        return;
      }
      const lenient = extracted === null ? null : formatValue(extracted, c.format);
      expect(lenient).toBe(c.expected);
      const strict = extracted === null ? null : formatValueStrict(extracted, c.format);
      expect(strict).toBe(c.expected);
    });
  }
});

describe('JsonSelector (FingerprintServiceTest selector cases)', () => {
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

  it('keeps the source text of numbers (PRV-20 acceptance)', () => {
    expect(extractJson('{"a": 0.50}', '$.a')).toBe('0.50');
    expect(extractJson('{"r": [{"f": 1}]}', '$.r[0].f')).toBe('1');
    expect(extractJson('{"r": [{"f": 1}]}', '$.r[1]')).toBeNull();
    expect(extractJson('{"o": {"x": 1}}', '$.o')).toBe('{"x":1}');
    expect(extractJson('{"n": 1E3, "m": -0.0, "k": 12345678901234567890}', '$.n')).toBe('1E3');
    expect(extractJson('{"m": -0.0}', '$.m')).toBe('-0.0');
    expect(extractJson('{"k": 12345678901234567890}', '$.k')).toBe('12345678901234567890');
  });

  it('selects the root with a bare $ and rejects other prefixes', () => {
    expect(extractJson('[1, 2]', '$')).toBe('[1,2]');
    expect(extractJson('[1, 2]', 'json:')).toBe('[1,2]');
    expect(extractJson('{"a": 1}', 'a')).toBeNull();
    expect(extractJson('{"a": 1}', '.a')).toBeNull();
  });

  it('returns null for empty segments, unclosed or non-integer indexes and other characters', () => {
    expect(extractJson('{"a": 1}', '$..a')).toBeNull();
    expect(extractJson('{"a": 1}', '$.')).toBeNull();
    expect(extractJson('{"a": [1]}', '$.a[')).toBeNull();
    expect(extractJson('{"a": [1]}', '$.a[x]')).toBeNull();
    expect(extractJson('{"a": [1]}', '$.a[0]x')).toBeNull();
    expect(extractJson('{"a": [1]}', '$.a[ 0]')).toBeNull();
    expect(extractJson('{"a": [1]}', '$.a[99999999999]')).toBeNull();
  });

  it('does not apply a key to an array or an index to an object', () => {
    expect(extractJson('[1]', '$.a')).toBeNull();
    expect(extractJson('{"a": 1}', '$[0]')).toBeNull();
  });

  // Known divergence of C1's reader from kotlinx (measured with kotlinx.serialization 1.11.0): a token that is not
  // quoted, such as `abc`, `NaN` or `01`, is a literal there and a syntax error here, which is what acadus-exp's
  // specification says. Pinned so the day it changes shows.
  it.fails('reads a loose token as a literal, as kotlinx does', () => {
    expect(extractJson('{"a": abc}', '$.a')).toBe('abc');
    expect(extractJson('{"a": NaN}', '$.a')).toBe('NaN');
    expect(extractJson('abc', '$')).toBe('abc');
  });

  it('reads JSON the way kotlinx does for structure errors', () => {
    expect(extractJson('  12  ', '$')).toBe('12');
    expect(extractJson('{"a": null}', '$.a')).toBe('null');
    expect(extractJson('{"a": 1,}', '$.a')).toBeNull();
    expect(extractJson('[1,]', '$')).toBeNull();
    expect(extractJson('{a: 1}', '$.a')).toBeNull();
    expect(extractJson('{"a": 1} x', '$.a')).toBeNull();
    expect(extractJson('', '$')).toBeNull();
    expect(extractJson('// c\n{}', '$')).toBeNull();
    expect(extractJson('{"a": "\\x"}', '$.a')).toBeNull();
    expect(extractJson('{"a": "unterminated', '$.a')).toBeNull();
    expect(extractJson(`${String.fromCharCode(0xfeff)}{"a": 1}`, '$.a')).toBeNull();
  });

  it('writes compact JSON with kotlinx escapes', () => {
    expect(extractJson('{"s": "a\\fb\\u007f\\u001f\\b\\"q\\\\"}', '$')).toBe(
      '{"s":"a\\fb\u007f\\u001f\\b\\"q\\\\"}',
    );
    expect(extractJson('{"é": [true, null, {"k": "v"}]}', '$')).toBe('{"é":[true,null,{"k":"v"}]}');
  });

  // Known defect of C1's reader: 50,000 nested brackets overflow the stack and the RangeError reaches the caller.
  // The selector has no business throwing for any file text, so this is pinned until `extractJson` catches it.
  it.fails('survives very deep nesting without throwing', () => {
    const deep = `${'['.repeat(50000)}${']'.repeat(50000)}`;
    expect(() => extractJson(deep, '$')).not.toThrow();
  });
});

describe('formatValue (FingerprintServiceTest format cases)', () => {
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

  it('PRV-22 acceptance', () => {
    expect(formatValue('0.9245', '.2%')).toBe('92.45%');
    expect(formatValue('0.12345', '.3f')).toBe('0.123');
    expect(formatValue('2.5', '%.0f')).toBe('3');
    expect(formatValue('1234567.891', '%,.2f')).toBe('1,234,567.89');
    expect(formatValue('abc', '.2f')).toBe('abc');
    expect(formatValue('1e-7', '%.8f')).toBe('0.00000010');
  });

  it('keeps the text without a format and for text that is not a number', () => {
    expect(formatValue('0.5', null)).toBe('0.5');
    expect(formatValue('0.5', undefined)).toBe('0.5');
    expect(formatValue('n/a', '%e')).toBe('n/a');
  });

  it('formats scientific and general conversions in the lenient form', () => {
    expect(formatValue('12345.678', '%e')).toBe('1.234568e+04');
    expect(formatValue('12345.678', '%.2E')).toBe('1.23E+04');
    expect(formatValue('0.000123456', '%g')).toBe('0.000123456');
    expect(formatValue('1234567', '%g')).toBe('1.23457e+06');
    expect(formatValue('2.5', '%s')).toBe('2.5');
    expect(formatValue('2.5', '%10.3s|')).toBe('       2.5|');
  });

  it('refuses the strict forms the run format does not fix', () => {
    expect(() => formatValueStrict('2.5', '%e')).toThrow(UnsupportedFormatError);
    expect(() => formatValueStrict('2.5', '%.1f%n')).toThrow(/%n/);
    expect(() => formatValueStrict('2.5', '%1$f')).toThrow(/argument index/);
    expect(() => formatValueStrict('2.5', '%#.0f')).toThrow(/# flag/);
    expect(formatValueStrict('n/a', '%e')).toBe('n/a');
  });

  it('uses Locale.ROOT separators regardless of the machine', () => {
    expect(formatValue('1234.5', '%,.1f')).toBe('1,234.5');
  });

  it('handles very large and very small numbers and huge precisions', () => {
    expect(formatValue('1e20', '%.1f')).toBe('100000000000000000000.0');
    expect(formatValue('1e-20', '%.2f')).toBe('0.00');
    expect(formatValue('0.5', '%.30f')).toBe('0.500000000000000000000000000000');
    expect(formatValue('1e308', '.0f').length).toBe(309);
  });
});

describe('CsvSelector', () => {
  it('PRV-21 acceptance', () => {
    expect(extractCsv('a,b\n1,2\n3,4', 'csv:col=b,row=last')).toBe('4');
    expect(extractCsv('a,b\n1,2\n3,4', 'csv:col=A,row=0')).toBe('1');
    expect(extractCsv('a,b\n1,2\n3,4', 'csv:col=c,row=0')).toBeNull();
    expect(extractCsv('a,b\n', 'csv:col=a,row=last')).toBeNull();
  });

  it('reads an integer column as a 0-based index, not checked against the header', () => {
    expect(extractCsv('a,b\n1,2', 'csv:col=1,row=0')).toBe('2');
    expect(extractCsv('a,b\n1,2', 'csv:col=7,row=0')).toBeNull();
    expect(extractCsv('a,b\n1,2', 'csv:col=-1,row=0')).toBeNull();
  });

  it('needs both col and row, and the last of each wins', () => {
    expect(extractCsv('a\n1', 'csv:col=a')).toBeNull();
    expect(extractCsv('a\n1', 'csv:row=0')).toBeNull();
    expect(extractCsv('a,b\n1,2', 'csv:col=a,col=b,row=0')).toBe('2');
  });

  it('splits lines at CRLF, LF and CR and drops blank lines', () => {
    expect(extractCsv('a\r\n1\r\n2\r\n', 'csv:col=a,row=last')).toBe('2');
    expect(extractCsv('a\r1\r2\r', 'csv:col=a,row=last')).toBe('2');
    expect(extractCsv('\n\na\n\n1\n   \n2\n', 'csv:col=a,row=last')).toBe('2');
  });

  it('keeps a comma inside quotes and drops the quotes', () => {
    expect(extractCsv('name,score\n"a,b",3', 'csv:col=name,row=0')).toBe('a,b');
    expect(extractCsv('name,score\n"x ""y"" z",3', 'csv:col=name,row=0')).toBe('x y z');
  });

  it('does not accept a row index past the data or below zero, and ignores the case of last', () => {
    expect(extractCsv('a\n1', 'csv:col=a,row=1')).toBeNull();
    expect(extractCsv('a\n1', 'csv:col=a,row=-1')).toBeNull();
    expect(extractCsv('a\n1\n2', 'csv:col=a,row=LAST')).toBe('2');
  });

  it('matches headers case-insensitively after trimming and trims the cell', () => {
    expect(extractCsv(' Acc ,b\n 0.5 ,2', 'csv:col=acc,row=0')).toBe('0.5');
    expect(extractCsv('a\n 5 ', 'csv:col=a,row=0')).toBe('5');
  });

  it('a short row has no cell', () => {
    expect(extractCsv('a,b\n1', 'csv:col=b,row=0')).toBeNull();
  });
});
