import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fixturePath } from '@acadus/test-fixtures';
import { compileGlob, isGlobInput } from '../../src/graph';

const oracle = JSON.parse(readFileSync(fixturePath('java-glob', 'oracle.json'), 'utf8')) as [
  string,
  string,
  boolean,
][];

describe('compileGlob against the JDK glob matcher', () => {
  it('has a useful number of cases', () => {
    expect(oracle.length).toBeGreaterThan(4000);
  });

  it('matches exactly what Paths and getPathMatcher match, and nothing for a pattern the JDK rejects', () => {
    const mismatches: string[] = [];
    for (const [glob, path, expected] of oracle) {
      const matches = compileGlob(glob);
      const actual = matches ? matches(path) : false;
      if (actual !== expected) {
        mismatches.push(
          `${JSON.stringify(glob)} on ${JSON.stringify(path)}: jdk ${expected}, port ${actual}`,
        );
      }
    }
    expect(mismatches).toEqual([]);
  });

  it('answers the PRV-26 acceptance cases', () => {
    expect(compileGlob('data/**/*.csv')!('data/a/b.csv')).toBe(true);
    expect(compileGlob('data/**/*.csv')!('data/a.txt')).toBe(false);
    expect(compileGlob('src/*.py')!('src/m.py')).toBe(true);
    expect(compileGlob('src/*.py')!('src/sub/m.py')).toBe(false);
  });

  it('returns null for patterns the JDK refuses', () => {
    for (const glob of ['a[', 'b{c', 'd[z-a]', '{a,{b,c}}', 'a\\', '[/]']) {
      expect(compileGlob(glob), glob).toBeNull();
    }
  });
});

describe('isGlobInput', () => {
  it('is true for *, ? and [ and for nothing else (a { alone is a plain name)', () => {
    expect(isGlobInput('data/*.csv')).toBe(true);
    expect(isGlobInput('a?')).toBe(true);
    expect(isGlobInput('k[0-9]')).toBe(true);
    expect(isGlobInput('x/{a,b}.txt')).toBe(false);
    expect(isGlobInput('plain/path.csv')).toBe(false);
  });
});
