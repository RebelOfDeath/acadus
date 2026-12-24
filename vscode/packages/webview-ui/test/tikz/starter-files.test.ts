/// <reference types="node" />
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { TikzSession } from '@acadus/tikz-engine';
import { describe, expect, it } from 'vitest';
import { BLOCKS, PALETTES, stylesFor, type Block, type Palette } from '../../src/tikz/blocks';

/**
 * The skill `figure-options` draws from a copy of the block library: the statements of each block and starter, and the
 * styles of each palette. `npx vitest run starter-files --update` writes the copies.
 */
const SKILL = path.resolve(
  import.meta.dirname,
  '../../../../../claude/acadus/skills/figure-options',
);
const starters = BLOCKS.filter((block) => block.category === 'Starters');
const components = BLOCKS.filter((block) => block.category !== 'Starters');

const file = (block: Block, head: string[]) =>
  [
    `% name: ${block.name}`,
    ...head,
    `% libraries: ${block.libraries.join(', ')}`.trimEnd(),
    '% The labels and numbers are samples.',
    '\\begin{tikzpicture}',
    block.statements,
    '\\end{tikzpicture}',
    '',
  ].join('\n');

const RGB = /\{rgb,255:red,(\d+);green,(\d+);blue,(\d+)\}/g;

/**
 * The styles of a palette with named colors in place of `{rgb,255:...}`: the diagram engine ends a `\tikzset` at the
 * semicolon in it, and an agent can shade a named color.
 */
function styleFile(palette: Palette): string {
  // Every role has its names, also where two roles share a color. The styles use the first name of a color.
  const colors: [name: string, color: string][] = [
    ['layerfill', palette.a.fill],
    ['layerline', palette.a.line],
    ['layerdeep', palette.deep],
    ['partnerfill', palette.b.fill],
    ['partnerline', palette.b.line],
    ['datafill', palette.c.fill],
    ['dataline', palette.c.line],
    ['plainfill', palette.n.fill],
    ['plainline', palette.n.line],
    ['lossfill', palette.d.fill],
    ['lossline', palette.d.line],
  ];
  const nameOf = (color: string) => colors.find(([, known]) => known === color)?.[0];
  const styles = Object.entries(stylesFor(palette)).map(([name, value]) => {
    for (const [color] of value.matchAll(RGB)) {
      if (nameOf(color) === undefined) colors.push([`${name}color`, color]);
    }
    return `  ${name}/.style={${value.replace(RGB, (color) => nameOf(color)!)}},`;
  });
  const definitions = colors.map(
    ([name, color]) =>
      `\\definecolor{${name}}{RGB}{${[...color.matchAll(/,(\d+)(?=[;}])/g)].map((m) => m[1]).join(',')}}`,
  );
  return [`% ${palette.name}`, ...definitions, '\\tikzset{', ...styles, '}', ''].join('\n');
}

const CATALOGUE = [
  '# Components',
  '',
  'Each is `components/<id>.tikz`. Generated from the block library of the diagram editor.',
  ...[...new Set(components.map((block) => block.category))].flatMap((category) => [
    '',
    `## ${category}`,
    '',
    '| Id | Draws | Also for |',
    '|---|---|---|',
    ...components
      .filter((block) => block.category === category)
      .map((b) => `| \`${b.id}\` | ${b.name} | ${b.keywords.join(', ')} |`),
  ]),
  '',
].join('\n');

const FILES = new Map<string, string>([
  ['components.md', CATALOGUE],
  ...starters.map((b) => [`starters/${b.id}.tikz`, file(b, [`% width: ${b.widthCm} cm`])] as const),
  ...components.map(
    (b) => [`components/${b.id}.tikz`, file(b, [`% category: ${b.category}`])] as const,
  ),
  ...PALETTES.map((palette) => [`styles/${palette.id}.tex`, styleFile(palette)] as const),
]);

describe('the block library in the figure-options skill', () => {
  it.each([...FILES])('%s is current', async (name, text) => {
    await expect(text).toMatchFileSnapshot(path.join(SKILL, name));
  });

  it.each(['starters', 'components', 'styles'])('%s has no other files', (folder) => {
    const wanted = [...FILES.keys()].filter((name) => name.startsWith(`${folder}/`));
    const present = readdirSync(path.join(SKILL, folder)).map((name) => `${folder}/${name}`);
    expect(present.filter((name) => !wanted.includes(name))).toEqual([]);
  });

  it.each(PALETTES.map((palette) => palette.id))(
    'the engine knows every style of %s from a preamble',
    async (id) => {
      const styles = FILES.get(`styles/${id}.tex`)!;
      const names = [...styles.matchAll(/^ {2}([a-z]+)\/\.style/gm)].map((match) => match[1]!);
      const source = [
        '\\documentclass{article}',
        '\\usepackage{tikz}',
        styles,
        '\\begin{document}',
        '\\begin{tikzpicture}',
        ...names.map((name, at) => `\\node[${name}] at (0,${at}) {};`),
        '\\end{tikzpicture}',
        '\\end{document}',
      ].join('\n');
      const snapshot = await new TikzSession().update({ source });
      const unknown = snapshot.diagnostics.filter((d) =>
        names.some((name) => d.message.endsWith(`:${name}`)),
      );
      expect(names.length).toBeGreaterThan(60);
      expect(unknown).toEqual([]);
    },
  );
});
