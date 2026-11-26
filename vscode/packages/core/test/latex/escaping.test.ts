import { describe, expect, it } from 'vitest';
import { escapeForLaTeX, unescapeFromLaTeX } from '../../src/latex';

describe('LaTeX escaping of values (MAN-10)', () => {
  it('testLaTeXEscaping', () => {
    expect(escapeForLaTeX('93.85%')).toBe('93.85\\%');
    expect(escapeForLaTeX('0.924')).toBe('0.924');
    expect(escapeForLaTeX('10#')).toBe('10\\#');
    expect(escapeForLaTeX('a & b')).toBe('a \\& b');
  });

  const table: [string, string][] = [
    ['93.85%', '93.85\\%'],
    ['10#', '10\\#'],
    ['a & b', 'a \\& b'],
    ['1_0', '1\\_0'],
    ['{a}', '\\{a\\}'],
    ['x~y', 'x\\textasciitilde{}y'],
    ['x^2', 'x\\textasciicircum{}2'],
    ['$5', '\\$5'],
    ['a$&b', 'a\\$\\&b'],
  ];
  it.each(table)('escapes %j as %j and reads it back', (raw, escaped) => {
    expect(escapeForLaTeX(raw)).toBe(escaped);
    expect(unescapeFromLaTeX(escaped)).toBe(raw);
  });

  it('FIXED: a backslash is written as \\textbackslash and reads back unchanged', () => {
    expect(escapeForLaTeX('a\\b')).toBe('a\\textbackslash b');
    expect(unescapeFromLaTeX('a\\textbackslash b')).toBe('a\\b');
    expect(escapeForLaTeX('a\\ b')).toBe('a\\textbackslash  b');
    expect(unescapeFromLaTeX('a\\textbackslash  b')).toBe('a\\ b');
    expect(escapeForLaTeX('end\\')).toBe('end\\textbackslash ');
    expect(unescapeFromLaTeX('end\\textbackslash ')).toBe('end\\');
    expect(escapeForLaTeX('\\\\')).toBe('\\textbackslash \\textbackslash ');
  });

  it('round-trips every special character together, in any order', () => {
    const raw = '\\%$#&_{}~^ \\textbackslash{} \\{ 100% of {x_1}^2 ~ $ # &';
    expect(unescapeFromLaTeX(escapeForLaTeX(raw))).toBe(raw);
    const reversed = [...raw].reverse().join('');
    expect(unescapeFromLaTeX(escapeForLaTeX(reversed))).toBe(reversed);
  });

  it('a dollar sign in the replacement is not read as a pattern', () => {
    expect(escapeForLaTeX('$&$1$$')).toBe('\\$\\&\\$1\\$\\$');
    expect(unescapeFromLaTeX('\\$\\&\\$1\\$\\$')).toBe('$&$1$$');
  });

  it('reads the forms that other tools and the Kotlin plugin wrote for a backslash', () => {
    expect(unescapeFromLaTeX('a\\textbackslash{}b')).toBe('a\\b');
    expect(unescapeFromLaTeX('a\\textbackslash\\{\\}b')).toBe('a\\b'); // what Kotlin actually wrote
  });

  it('leaves text without escapes, and the empty string, alone', () => {
    expect(escapeForLaTeX('')).toBe('');
    expect(unescapeFromLaTeX('plain text 0.5')).toBe('plain text 0.5');
    expect(escapeForLaTeX('naïve 项目 📈')).toBe('naïve 项目 📈');
  });
});
