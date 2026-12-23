import { TikzSession, checkPicture, describePicture } from '@acadus/tikz-engine';
import { describe, expect, it } from 'vitest';
import { BLOCKS, PALETTES, stylesFor } from '../../src/tikz/blocks';
import { blockPicture } from '../../src/tikz/blocks/preview';

const PT_PER_CM = 72.27 / 2.54;
const starters = BLOCKS.filter((block) => block.category === 'Starters');

describe('starter figures', () => {
  it('offers one for every layout, among them a full width one for two column venues', () => {
    expect(starters.length).toBeGreaterThanOrEqual(6);
    expect(starters.some((block) => block.widthCm === 17.1)).toBe(true);
  });

  it.each(PALETTES.flatMap((palette) => starters.map((block) => [palette, block] as const)))(
    '$0.id: $1.id passes the figure checks at its width',
    async (palette, block) => {
      const all: Record<string, string> = stylesFor(palette);
      const styles = Object.fromEntries(Object.keys(block.styles).map((n) => [n, all[n]!]));
      const snapshot = await new TikzSession().update({
        source: blockPicture({ ...block, styles }),
      });
      const findings = checkPicture(describePicture(snapshot), {
        columnWidthPt: block.widthCm! * PT_PER_CM,
      });
      expect(findings.map((f) => `${f.check}: ${f.message}`)).toEqual([]);
    },
  );
});
