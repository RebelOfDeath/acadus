import { describe, expect, it } from 'vitest';
import { TikzSession } from '../src';

const picture = (body: string, options = ''): string =>
  `\\begin{tikzpicture}${options}\n${body}\n\\end{tikzpicture}\n`;

const node = (definitions: string): string => `${definitions}\n${picture('\\node {\\qa};')}`;
const statement = (definitions: string): string => `${definitions}\n${picture('\\qa')}`;

const chain = Array.from(
  { length: 8 },
  (_, level) =>
    `s${level}/.style={${Array(10)
      .fill(`s${level + 1}`)
      .join(',')}}`,
).join(', ');

const cases: Record<string, [code: string, source: string]> = {
  'direct recursion in text': ['macro-expansion-limit', node('\\def\\qa{\\qa}')],
  'direct recursion as a statement': ['macro-expansion-limit', statement('\\def\\qa{\\qa}')],
  'a definition that doubles': ['macro-expansion-limit', node('\\def\\qa{\\qa\\qa}')],
  'a definition that draws and calls itself': [
    'macro-expansion-limit',
    statement('\\def\\qa{\\draw (0,0) -- (1,1); \\qa}'),
  ],
  'mutual recursion': ['macro-expansion-limit', node('\\def\\qa{\\qb\\qb}\\def\\qb{\\qa\\qa}')],
  'mutual recursion as a statement': [
    'macro-expansion-limit',
    statement('\\def\\qa{\\qb}\\def\\qb{\\qa \\qa}'),
  ],
  'an argument that grows': [
    'macro-expansion-limit',
    `\\def\\qa#1{\\qa{#1#1}}\n${picture('\\node {\\qa{xx}};')}`,
  ],
  'ten times ten without recursion': [
    'macro-expansion-limit',
    node(
      Array.from(
        { length: 7 },
        (_, i) => `\\def\\q${'abcdefg'[i]}{${`\\q${'bcdefgh'[i]}`.repeat(10)}}`,
      ).join(''),
    ),
  ],
  'a huge foreach range': [
    'foreach-expansion-limit',
    picture('\\foreach \\i in {1,...,1000000000} \\fill (\\i,0) circle (1pt);'),
  ],
  'a foreach range with no step': [
    'foreach-expansion-limit',
    picture('\\foreach \\i in {5,5,...,1} \\fill (\\i,0) circle (1pt);'),
  ],
  'a huge foreach on a path': [
    'foreach-expansion-limit',
    picture('\\draw (0,0) \\foreach \\i in {1,...,100000000} { -- (\\i,0) };'),
  ],
  'styles that use each other': [
    'custom-style-recursion',
    picture('\\node[a] {x};', '[a/.style={b}, b/.style={a}]'),
  ],
  'a style that doubles itself': [
    'custom-style-recursion',
    picture('\\draw[a] (0,0) -- (1,1);', '[a/.style={a,a}]'),
  ],
  'styles that multiply': ['style-expansion-limit', picture('\\node[s0] {x};', `[${chain}]`)],
  'too many samples': [
    'plot-sample-limit',
    picture('\\draw[domain=0:1,samples=1000000000] plot (\\x,\\x);'),
  ],
  'a half-typed decorate': [
    'invalid-decorate-operation',
    picture(
      '\\draw decorate [decoration={crosses,transform={shift only},shape siz{e=2mm}] {(0,0) -- (1,1)};',
    ),
  ],
  'a half-typed decoration with text': [
    'invalid-decorate-operation',
    picture('\\path decorate [decoration={text along path,\n     text={Some text'),
  ],
  'a number after z in an svg path': [
    'invalid-svg-path-data',
    picture('\\draw (0,0) svg {h 1 z 5} -- (0,1);'),
  ],
  'a comment in an svg path, which leaves it unclosed': [
    'missing-group-close',
    picture('\\draw (0,0) -- (1,0) svg {h 1%0 z} -- (0,1);'),
  ],
  'a grid with a tiny step': [
    'grid-line-limit',
    picture('\\draw[step=0.0001pt] (0,0) grid (10,10);'),
  ],
};

describe('a picture that would expand without end', () => {
  it.each(Object.entries(cases))(
    '%s ends in a diagnostic',
    async (_name, [code, source]) => {
      const started = Date.now();
      const snapshot = await new TikzSession().update({ source });
      // The diagnostic shows that a limit stopped the expansion. The time is a wide bound, about ten times
      // what a laptop needs, because a busy CI runner is several times slower.
      expect(snapshot.diagnostics.map((d) => d.code)).toContain(code);
      expect(Date.now() - started).toBeLessThan(10_000);
    },
    30_000,
  );

  it('names the macro', async () => {
    const snapshot = await new TikzSession().update({ source: node('\\def\\qa{\\qa}') });
    expect(snapshot.diagnostics.map((d) => d.message)).toContain(
      'The expansion of \\qa does not end. It may call itself.',
    );
  });

  it('leaves ordinary macros, loops and styles alone', async () => {
    const source = `\\def\\qa{A}\\def\\qb{\\qa\\qa}\n${picture(
      '\\foreach \\i in {1,...,50} \\node[c] at (\\i,0) {\\qb};',
      '[b/.style={draw}, c/.style={b,fill=red}]',
    )}`;
    const snapshot = await new TikzSession().update({ source });
    expect(snapshot.diagnostics).toEqual([]);
  });
});
