/// <reference types="node" />
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BLOCKS } from '../../src/tikz/blocks';
import { blockPicture } from '../../src/tikz/blocks/preview';

/** The skill `figure-options` starts from copies of the starters. `npx vitest run -u starter-files` writes them. */
const FOLDER = path.resolve(
  import.meta.dirname,
  '../../../../../claude/acadus/skills/figure-options/starters',
);
const starters = BLOCKS.filter((block) => block.category === 'Starters');

describe('starters of the figure-options skill', () => {
  it.each(starters)('$id is the starter of the block library', async (block) => {
    const text = [
      `% name: ${block.name}`,
      `% width: ${block.widthCm} cm`,
      `% libraries: ${block.libraries.join(', ')}`,
      '% The labels and numbers are samples.',
      blockPicture(block),
    ].join('\n');
    await expect(text).toMatchFileSnapshot(path.join(FOLDER, `${block.id}.tikz`));
  });

  it('has no other files', () => {
    expect(readdirSync(FOLDER).sort()).toEqual(starters.map((block) => `${block.id}.tikz`).sort());
  });
});
