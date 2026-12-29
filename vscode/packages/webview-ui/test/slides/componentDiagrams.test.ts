import { describe, expect, it } from 'vitest';
import { COMPONENTS } from '@acadus/slides';
import { TikzSession } from '@acadus/tikz-engine';

const pictures = COMPONENTS.flatMap(({ id, source }) => {
  const picture = /\\begin\{tikzpicture\}[^]*\\end\{tikzpicture\}/.exec(source)?.[0];
  return picture ? [[id, picture] as const] : [];
});

describe('diagrams of the slide components', () => {
  it.each(pictures)('%s opens in the diagram editor', async (_, source) => {
    const snapshot = await new TikzSession().update({ source });
    expect(snapshot.svg).toContain('<svg');
    expect(snapshot.diagnostics.filter(({ severity }) => severity === 'error')).toEqual([]);
  });
});
