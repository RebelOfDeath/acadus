/// <reference types="node" />
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BLOCKS, PALETTES, stylesFor, type Block } from '../../src/tikz/blocks';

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
  ...PALETTES.map(
    (palette) =>
      [
        `styles/${palette.id}.tex`,
        [
          `% ${palette.name}`,
          '\\tikzset{',
          ...Object.entries(stylesFor(palette)).map(([name, v]) => `  ${name}/.style={${v}},`),
          '}',
          '',
        ].join('\n'),
      ] as const,
  ),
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
});
