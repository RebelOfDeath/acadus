import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  detectScriptArtifacts,
  producerIdOfScript,
  runBlockForScript,
  scriptLanguageOf,
  stripComment,
  type ScriptLanguage,
} from '../../src/languages';

interface DetectionCase {
  name: string;
  language: ScriptLanguage;
  source: string;
  expected: { path: string; kind: string }[];
}

const here = path.dirname(fileURLToPath(import.meta.url));
const cases = JSON.parse(
  readFileSync(path.join(here, '..', 'fixtures', 'language-detection', 'cases.json'), 'utf8'),
) as DetectionCase[];

describe('line-based artifact detection (the shared cases)', () => {
  it('has a case for every language', () => {
    expect(new Set(cases.map((c) => c.language))).toEqual(
      new Set(['r', 'julia', 'matlab', 'stata']),
    );
  });

  it.each(cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const found = detectScriptArtifacts(c.language, c.source).map((a) => ({
      path: a.path,
      kind: a.kind,
    }));
    expect(found).toEqual(c.expected);
  });
});

describe('the details of a candidate', () => {
  it('numbers lines from one, names the id after the file and keeps the path as written', () => {
    const [figure, value] = detectScriptArtifacts(
      'r',
      'x <- 1\nggsave("out/My Plot.png")\nwrite.csv(x, "out\\\\r.csv")\n',
    );
    expect(figure).toMatchObject({
      kind: 'figure',
      path: 'out/My Plot.png',
      suggestedId: 'fig_My Plot',
      line: 2,
    });
    expect(figure!.range).toEqual({
      start: { line: 1, character: 0 },
      end: { line: 1, character: 'ggsave("out/My Plot.png"'.length },
    });
    expect(value).toMatchObject({ kind: 'value', path: 'out\\\\r.csv', line: 3 });
  });

  it('reads a call that continues on the next line as far as its line goes', () => {
    expect(
      detectScriptArtifacts(
        'r',
        'write.csv(df,\n  "out/a.csv")\nwrite.csv(df, "out/b.csv",\n  row.names = FALSE)\n',
      ).map((a) => a.path),
    ).toEqual(['out/b.csv']);
  });
});

describe('comments', () => {
  it('strips by language and keeps strings', () => {
    expect(stripComment('a <- "#" # c', 'r')).toBe('a <- "#" ');
    expect(stripComment("a = 'x%' % c", 'matlab')).toBe("a = 'x%' ");
    expect(stripComment("a = b' % c", 'matlab')).toBe("a = b' ");
    expect(stripComment('  * note', 'stata')).toBe('');
    expect(stripComment('gen x = 1 // note', 'stata')).toBe('gen x = 1 ');
    expect(stripComment('di "a//b"', 'stata')).toBe('di "a//b"');
  });
});

describe('script languages', () => {
  it('maps extensions', () => {
    expect(scriptLanguageOf('a/b.R')).toBe('r');
    expect(scriptLanguageOf('b.r')).toBe('r');
    expect(scriptLanguageOf('b.jl')).toBe('julia');
    expect(scriptLanguageOf('b.m')).toBe('matlab');
    expect(scriptLanguageOf('b.do')).toBe('stata');
    expect(scriptLanguageOf('b.py')).toBeNull();
    expect(scriptLanguageOf('Makefile')).toBeNull();
  });

  it('writes the run block, with .m following the preference', () => {
    expect(runBlockForScript('a/fit.R', 'matlab')).toEqual({ kind: 'r', script: 'a/fit.R' });
    expect(runBlockForScript('fit.jl', 'matlab')).toEqual({ kind: 'julia', script: 'fit.jl' });
    expect(runBlockForScript('fit.m', 'matlab')).toEqual({ kind: 'matlab', script: 'fit.m' });
    expect(runBlockForScript('fit.m', 'octave')).toEqual({ kind: 'octave', script: 'fit.m' });
    expect(runBlockForScript('fit.do', 'octave')).toEqual({ kind: 'stata', script: 'fit.do' });
    expect(runBlockForScript('fit.py', 'matlab')).toBeNull();
  });

  it('derives the producer id from the file name', () => {
    expect(producerIdOfScript('analysis/fit.R')).toBe('fit');
    expect(producerIdOfScript('analysis/fit.py')).toBe('fit');
    expect(producerIdOfScript('fit.do')).toBe('fit');
    expect(producerIdOfScript('Makefile')).toBe('Makefile');
    expect(producerIdOfScript('a.b.c')).toBe('a.b.c');
  });
});
