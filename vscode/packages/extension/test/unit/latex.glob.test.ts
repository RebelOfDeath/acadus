import { describe, expect, it } from 'vitest';
import { enabledPatterns, excludePredicate, globToRegExp } from '../../src/latex/glob';

const matches = (pattern: string, path: string) => globToRegExp(pattern).test(path);

describe('globToRegExp', () => {
  it('matches ** across folders, also at the start', () => {
    expect(matches('**/node_modules', 'node_modules')).toBe(true);
    expect(matches('**/node_modules', 'a/b/node_modules')).toBe(true);
    expect(matches('**/node_modules', 'a/node_modules_x')).toBe(false);
    expect(matches('**/.git', '.git')).toBe(true);
    expect(matches('build/**', 'build/x/y.tex')).toBe(true);
    expect(matches('build/**', 'src/build/x.tex')).toBe(false);
    expect(matches('a/**/z.tex', 'a/z.tex')).toBe(true);
    expect(matches('a/**/z.tex', 'a/b/c/z.tex')).toBe(true);
  });

  it('matches * and ? inside one name only', () => {
    expect(matches('docs/*.tex', 'docs/a.tex')).toBe(true);
    expect(matches('docs/*.tex', 'docs/sub/a.tex')).toBe(false);
    expect(matches('a?.tex', 'ab.tex')).toBe(true);
    expect(matches('a?.tex', 'a/.tex')).toBe(false);
  });

  it('matches a pattern without a slash at any depth', () => {
    expect(matches('*.bak', 'x.bak')).toBe(true);
    expect(matches('*.bak', 'deep/er/x.bak')).toBe(true);
    expect(matches('node_modules', 'a/node_modules')).toBe(true);
    expect(matches('*.bak', 'x.bak.tex')).toBe(false);
  });

  it('supports alternatives and character classes', () => {
    expect(matches('**/*.{aux,log}', 'a/main.log')).toBe(true);
    expect(matches('**/*.{aux,log}', 'a/main.tex')).toBe(false);
    expect(matches('f[0-9].tex', 'f3.tex')).toBe(true);
    expect(matches('f[!0-9].tex', 'f3.tex')).toBe(false);
    expect(matches('f[!0-9].tex', 'fa.tex')).toBe(true);
  });

  it('escapes regular expression characters and handles backslashes and spaces and unicode', () => {
    expect(matches('a+b(1).tex', 'a+b(1).tex')).toBe(true);
    expect(matches('a+b(1).tex', 'aab(1).tex')).toBe(false);
    expect(matches('my notes/**', 'my notes/x.tex')).toBe(true);
    expect(matches('論文/**', '論文/a.tex')).toBe(true);
    expect(matches('a\\b\\*.tex', 'a/b/c.tex')).toBe(true);
    expect(matches('[abc', '[abc')).toBe(true);
  });
});

describe('excludePredicate', () => {
  it('is undefined with no enabled pattern', () => {
    expect(excludePredicate(undefined, {})).toBeUndefined();
    expect(excludePredicate({ '**/x': false })).toBeUndefined();
  });

  it('combines files.exclude and search.exclude and ignores conditional entries', () => {
    const exclude = excludePredicate(
      { '**/.git': true, '**/*.tmp': false, '**/gen': { when: '$(basename).tex' } },
      { 'archive/**': true },
    );
    expect(exclude).toBeDefined();
    expect(exclude?.('.git', true)).toBe(true);
    expect(exclude?.('archive/old.tex', false)).toBe(true);
    expect(exclude?.('gen', true)).toBe(false);
    expect(exclude?.('paper/main.tex', false)).toBe(false);
    expect(exclude?.('x.tmp', false)).toBe(false);
  });

  it('accepts Windows separators and a leading ./', () => {
    const exclude = excludePredicate({ 'archive/**': true });
    expect(exclude?.('archive\\old.tex', false)).toBe(true);
    expect(exclude?.('./archive/old.tex', false)).toBe(true);
  });
});

describe('enabledPatterns', () => {
  it('lists only patterns set to true', () => {
    expect(enabledPatterns({ a: true, b: false, c: { when: 'x' }, d: 'yes' })).toEqual(['a']);
    expect(enabledPatterns(undefined)).toEqual([]);
  });
});
