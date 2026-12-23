import { describe, expect, it } from 'vitest';
import { TikzSession } from '../src/index';
import { needsArrowsMeta } from '../src/libraries';
import { WITH_LIBRARY, WITHOUT_LIBRARY } from './arrowSamples';

const picture = (body: string) => `\\begin{tikzpicture}\n${body}\n\\end{tikzpicture}\n`;

describe('the arrows.meta library', () => {
  it.each(WITHOUT_LIBRARY)('is not asked for by %s', (body) => {
    expect(needsArrowsMeta(picture(body))).toBe(false);
  });

  it.each(WITH_LIBRARY)('is asked for by %s', (body) => {
    expect(needsArrowsMeta(picture(body))).toBe(true);
  });

  it('is left out of what a plain arrow requires and kept for a Stealth tip', async () => {
    const required = async (body: string) =>
      (await new TikzSession().update({ source: picture(body) })).semantic.scene
        .requiredTikzLibraries;
    expect(await required('\\draw[->] (0,0) -- (1,0);')).not.toContain('arrows.meta');
    expect(await required('\\draw[-Stealth] (0,0) -- (1,0);')).toContain('arrows.meta');
  });
});
