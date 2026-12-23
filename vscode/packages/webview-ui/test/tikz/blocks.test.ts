import { TikzSession } from '@acadus/tikz-engine';
import { describe, expect, it } from 'vitest';
import { BLOCKS, searchBlocks } from '../../src/tikz/blocks';
import { blockPicture } from '../../src/tikz/blocks/preview';

describe('blocks', () => {
  it('have unique ids and only the styles they use', () => {
    expect(new Set(BLOCKS.map((block) => block.id)).size).toBe(BLOCKS.length);
    for (const block of BLOCKS) {
      expect(block.keywords.length, block.id).toBeGreaterThan(0);
      for (const name of Object.keys(block.styles))
        expect(block.statements, `${block.id}: ${name}`).toMatch(
          new RegExp(`[\\[ ,]${name}[\\],]`),
        );
    }
  });

  it('are found by name and keyword', () => {
    expect(searchBlocks('trapezium').map((block) => block.id)).toEqual(['encoder', 'decoder']);
    expect(searchBlocks('  ')).toBe(BLOCKS);
    expect(searchBlocks('no such thing')).toEqual([]);
  });

  it.each(BLOCKS.map((block) => [block.id, block] as const))(
    '%s is drawn by the engine without diagnostics',
    async (_id, block) => {
      const snapshot = await new TikzSession().update({ source: blockPicture(block) });
      expect(snapshot.diagnostics).toEqual([]);
      expect(snapshot.bounds.size).toBeGreaterThan(0);
    },
  );
});
