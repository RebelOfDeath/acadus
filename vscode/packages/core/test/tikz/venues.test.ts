import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { TikzContextServiceKey } from '../../src';
import { useTempProjects } from '../../src/testing/vitest';
import { describePicture, TikzSession } from '../../../tikz-engine/src/index';
import { venueProjects, venueWorkspace } from './venues';

const temp = useTempProjects();

// The preambles make the engine hang or fail when its handling of them breaks. The sizes are those that TeX
// gives the same figure (venues.integration.test.ts compares them).
describe('a figure in each venue template and common class', () => {
  it.each(Object.entries(venueProjects()))('%s is read and measured', async (name, files) => {
    const project = await temp.create(undefined, { files });
    const workspace = venueWorkspace(project.dir, project.dir);
    const file = path.join(project.dir, 'fig.tex');
    const source = files['fig.tex'] as string;
    const context = await workspace.get(TikzContextServiceKey).contextFor(file, source);
    const snapshot = await new TikzSession().update({ source, context: context.context });
    expect(snapshot.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const { widthPt, heightPt, nodes } = describePicture(snapshot);
    expect(nodes).toHaveLength(4);
    const width = { 'article-12pt': 228, beamer: 211 }[name] ?? 205;
    expect(Math.abs(widthPt - width)).toBeLessThan(0.04 * width);
    expect(heightPt).toBeGreaterThan(40);
    expect(heightPt).toBeLessThan(48);
  });
});
