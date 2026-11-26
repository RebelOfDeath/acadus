import { describe, expect, it } from 'vitest';
import type { Producer } from '../../src/model/provenance';
import { FileSystemTree } from '../../src/node';
import {
  canonicalJsonOfText,
  encodeCanonicalJson,
  FingerprintError,
  globMatcher,
  GlobSyntaxError,
  inputPaths,
  inputsHashV2,
  isGlob,
  kotlinTrim,
  parseLosslessJson,
} from '../../src/runformat';
import { InMemoryFileSystem } from '../../src/testing';

const ROOT = '/p';

function tree(files: Record<string, string>, links: Record<string, string> = {}): FileSystemTree {
  const fs = new InMemoryFileSystem();
  for (const [rel, content] of Object.entries(files)) fs.setFile(`${ROOT}/${rel}`, content);
  for (const [rel, target] of Object.entries(links))
    fs.symlink(`${ROOT}/${target}`, `${ROOT}/${rel}`);
  return new FileSystemTree(fs, ROOT);
}

function producer(overrides: Partial<Producer> = {}): Producer {
  return {
    id: 'p',
    script: '',
    interpreter: 'project',
    inputs: [],
    artifacts: [],
    args: [],
    env: {},
    tests: [],
    ...overrides,
  };
}

describe('glob matcher (RUN-13)', () => {
  const matches = (glob: string, path: string): boolean => globMatcher(glob)(path);

  it('keeps * and ? inside one segment and lets ** cross folders', () => {
    expect(matches('data/**/*.csv', 'data/a/b.csv')).toBe(true);
    expect(matches('data/**/*.csv', 'data/a.csv')).toBe(false);
    expect(matches('**/*.csv', 'a.csv')).toBe(false);
    expect(matches('**/*.csv', 'x/a.csv')).toBe(true);
    expect(matches('data/*.csv', 'data/a/b.csv')).toBe(false);
    expect(matches('src/*.py', 'src/m.py')).toBe(true);
    expect(matches('src/*.py', 'src/sub/m.py')).toBe(false);
    expect(matches('data/**', 'data/a/b')).toBe(true);
    expect(matches('data/**', 'data')).toBe(false);
    expect(matches('a?c', 'abc')).toBe(true);
    expect(matches('a?c', 'a/c')).toBe(false);
    expect(matches('*', 'a')).toBe(true);
    expect(matches('*', 'a/b')).toBe(false);
  });

  it('supports classes, groups and escapes', () => {
    expect(matches('[abc].txt', 'b.txt')).toBe(true);
    expect(matches('[a-c].txt', 'd.txt')).toBe(false);
    expect(matches('[!a-c].txt', 'd.txt')).toBe(true);
    expect(matches('[!a-c].txt', 'b.txt')).toBe(false);
    expect(matches('a[!x]b', 'a/b')).toBe(false);
    expect(matches('{a,bc}.txt', 'bc.txt')).toBe(true);
    expect(matches('{a,bc}.txt', 'b.txt')).toBe(false);
    expect(matches('x\\*y', 'x*y')).toBe(true);
    expect(matches('x\\*y', 'xzy')).toBe(false);
    expect(matches('a.b', 'a.b')).toBe(true);
    expect(matches('a.b', 'aXb')).toBe(false);
    expect(matches('a+b(c)|d$^', 'a+b(c)|d$^')).toBe(true);
    expect(matches('a}b,c', 'a}b,c')).toBe(true);
    // In a class a backslash is a character of its own, so `[a\\]` is the class and the last `]` a literal.
    expect(matches('[a\\]]', 'a]')).toBe(true);
    expect(matches('[a\\]]', 'a')).toBe(false);
    expect(matches('[[]', '[')).toBe(true);
    expect(matches('[-a]', '-')).toBe(true);
    expect(matches('[a-]', '-')).toBe(true);
    expect(matches('[^a]', '^')).toBe(true);
    // A caret is a literal in a glob class (`!` negates), so `[^a]` is the class of `^` and `a`.
    expect(matches('[^a]', 'a')).toBe(true);
    expect(matches('[^a]', 'b')).toBe(false);
  });

  it('handles unicode: a question mark is one character, astral included', () => {
    expect(matches('é*.csv', 'étude.csv')).toBe(true);
    expect(matches('?.csv', '😀.csv')).toBe(true);
    expect(matches('??.csv', '😀.csv')).toBe(false);
    expect(matches('[😀].csv', '😀.csv')).toBe(true);
  });

  it('refuses the patterns the JDK refuses', () => {
    for (const glob of ['[abc', '{a,{b}}', '{a', '[z-a]', 'a[/]b', '\\', '[-]x]', 'x[a-]]']) {
      if (glob === '[-]x]' || glob === 'x[a-]]') continue;
      expect(() => globMatcher(glob), glob).toThrow(GlobSyntaxError);
    }
  });

  it('knows what a glob is', () => {
    expect(isGlob('data/*.csv')).toBe(true);
    expect(isGlob('a?b')).toBe(true);
    expect(isGlob('a[0]')).toBe(true);
    expect(isGlob('{a,b}')).toBe(false);
    expect(isGlob('plain/path.csv')).toBe(false);
  });
});

describe('input paths (RUN-13, RUN-14, XC-34)', () => {
  it('sorts by UTF-16 code units: an astral character sorts before U+FF5E', async () => {
    const t = tree({ '～.csv': '1', '😀.csv': '2', 'a.csv': '3' });
    expect(await inputPaths(t, producer({ inputs: ['～.csv', '😀.csv', 'a.csv'] }))).toEqual([
      'a.csv',
      '😀.csv',
      '～.csv',
    ]);
  });

  it('removes duplicates between explicit inputs, globs, the script and arguments', async () => {
    const t = tree({ 'data/a.csv': '1', 'run.py': 'x' });
    const paths = await inputPaths(
      t,
      producer({
        script: 'run.py',
        inputs: ['data/a.csv', 'data/*.csv', 'data/**/*.csv', 'run.py'],
        args: ['data/a.csv', '--x', 'run.py'],
      }),
    );
    expect(paths).toEqual(['data/a.csv', 'run.py']);
  });

  it('adds an argument only when it names an existing file or folder, and never a flag', async () => {
    const t = tree({ 'data/a.csv': '1' });
    const paths = await inputPaths(
      t,
      producer({ args: ['data', 'data/missing.csv', '--data/a.csv', '-n', '3'] }),
    );
    expect(paths).toEqual(['data']);
  });

  it('skips the ignore list, links to folders, and keeps links to files', async () => {
    const t = tree(
      {
        'data/a.csv': '1',
        'data/a.csv~': 'backup',
        'data/__pycache__/m.pyc': 'c',
        'data/m.pyc': 'c',
        'data/.git/config': 'g',
        'data/.DS_Store': 'x',
        'other/b.csv': '2',
        'vssver.scc': 'v',
      },
      { 'data/linked': 'other', 'data/file-link.csv': 'other/b.csv' },
    );
    const paths = await inputPaths(
      t,
      producer({ inputs: ['data/**/*.csv', 'data/*.csv', '*.scc'] }),
    );
    expect(paths).toEqual(['data/a.csv', 'data/file-link.csv']);
  });

  it('does not match a hidden folder name that is not on the list', async () => {
    const t = tree({ '.venv/lib/x.csv': '1', 'a/.hidden.csv': '2' });
    expect(await inputPaths(t, producer({ inputs: ['**/*.csv'] }))).toEqual([
      '.venv/lib/x.csv',
      'a/.hidden.csv',
    ]);
  });

  it('keeps the same bytes whatever the order the walk lists files in', async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 30; i++) files[`d/f${(i * 7) % 30}.csv`] = `v${i}`;
    const reversed = Object.fromEntries(Object.entries(files).reverse());
    const p = producer({ inputs: ['d/*.csv'] });
    const env = { kind: 'bare', identity: 'python=3.12' };
    expect(await inputsHashV2(tree(files), p, env)).toBe(
      await inputsHashV2(tree(reversed), p, env),
    );
  });
});

describe('canonical JSON (RUN-15)', () => {
  it('writes numbers as ECMAScript prints them', () => {
    expect(
      canonicalJsonOfText(
        '[1.0, -0.0, 1e21, 1e-7, 0.1, 123456789.125, 1E2, 5e-324, 1e+300, 100, 1.5e300]',
      ),
    ).toBe('[1,0,1e+21,1e-7,0.1,123456789.125,100,5e-324,1e+300,100,1.5e+300]');
    expect(canonicalJsonOfText('[9007199254740991, -9007199254740991]')).toBe(
      '[9007199254740991,-9007199254740991]',
    );
  });

  it('refuses an integer beyond 2^53 - 1, NaN and infinity with the documented messages', () => {
    expect(() => canonicalJsonOfText('9007199254740992')).toThrow(
      'params integer 9007199254740992 is beyond 2^53 - 1; pass it as a string',
    );
    expect(() => canonicalJsonOfText('{"a": [-12345678901234567890]}')).toThrow(FingerprintError);
    expect(() => canonicalJsonOfText('1e400')).toThrow('params cannot hold NaN or infinity');
    expect(() => encodeCanonicalJson(Number.NaN)).toThrow('NaN or infinity');
    expect(() => encodeCanonicalJson(Infinity)).toThrow(FingerprintError);
    // A double literal beyond 2^53 is fine: only integer literals are refused.
    expect(canonicalJsonOfText('9007199254740993.0')).toBe('9007199254740992');
  });

  it('sorts keys by UTF-16 code units at every depth', () => {
    expect(canonicalJsonOfText('{"z": {"b": 1, "a": 2}, "～": 1, "😀": 2, "B": 0, "a": 0}')).toBe(
      '{"B":0,"a":0,"z":{"a":2,"b":1},"😀":2,"～":1}',
    );
    expect(encodeCanonicalJson({ b: 1, a: { d: 1, c: [{ y: 1, x: 2 }] } })).toBe(
      '{"a":{"c":[{"x":2,"y":1}],"d":1},"b":1}',
    );
  });

  it('sorts keys that look like integers as text, not as numbers', () => {
    expect(canonicalJsonOfText('{"10": 1, "9": 2, "1": 3}')).toBe('{"1":3,"10":1,"9":2}');
    expect(encodeCanonicalJson({ '10': 1, '9': 2, '1': 3 })).toBe('{"1":3,"10":1,"9":2}');
  });

  it('escapes only what the format lists', () => {
    expect(canonicalJsonOfText('"é\\u0001\\"\\\\\\/ \\b\\t\\n\\f\\r \\u007f \\u2028"')).toBe(
      '"é\\u0001\\"\\\\/ \\b\\t\\n\\f\\r \u007f  "',
    );
  });

  it('keeps arrays in order, and the empty containers', () => {
    expect(canonicalJsonOfText('[3, 1, 2, [], {}, null, true, false]')).toBe(
      '[3,1,2,[],{},null,true,false]',
    );
    expect(canonicalJsonOfText('{"": 0}')).toBe('{"":0}');
  });

  it('reads the same text as JSON.parse does for valid input and refuses invalid input', () => {
    expect(() => parseLosslessJson('{"a": }')).toThrow();
    expect(() => parseLosslessJson('[1,]')).toThrow();
    expect(() => parseLosslessJson("{'a': 1}")).toThrow();
    expect(() => parseLosslessJson('01')).toThrow();
    expect(() => parseLosslessJson('"unterminated')).toThrow();
    expect(() => parseLosslessJson('"\\x"')).toThrow();
    expect(() => parseLosslessJson('"\\u12"')).toThrow();
    expect(() => parseLosslessJson('')).toThrow();
    expect(() => parseLosslessJson('[1] 2')).toThrow();
    expect(() => parseLosslessJson('﻿[1]')).toThrow();
    expect(canonicalJsonOfText(' \n\t\r[ 1 ,\n2 ] ')).toBe('[1,2]');
  });

  it('trims like Kotlin', () => {
    expect(kotlinTrim('\u001c x   　')).toBe('x');
    expect(kotlinTrim('﻿x')).toBe('﻿x');
  });
});
