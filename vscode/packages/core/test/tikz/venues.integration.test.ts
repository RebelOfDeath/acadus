import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { TikzContextServiceKey, TikzPreviewServiceKey } from '../../src';
import { useTempProjects } from '../../src/testing/vitest';
import { describePicture, TikzSession } from '../../../tikz-engine/src/index';
import { venueProjects, venueWorkspace } from './venues';

const temp = useTempProjects();
const rows: string[] = [];

function has(command: string, versionFlag: string): boolean {
  try {
    execFileSync(command, [versionFlag], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// The sizes come from a real TeX distribution and from pdfinfo (poppler).
const tools = has('pdflatex', '--version') && has('kpsewhich', '--version') && has('pdfinfo', '-v');

describe.skipIf(!tools)('a figure in each venue template and common class', () => {
  it.each(Object.entries(venueProjects()))('%s', async (name, files) => {
    const project = await temp.create(undefined, { files });
    const cache = await temp.create();
    const workspace = venueWorkspace(project.dir, cache.dir);
    const file = path.join(project.dir, 'fig.tex');
    const source = files['fig.tex'] as string;
    const context = await workspace.get(TikzContextServiceKey).contextFor(file, source);
    const snapshot = await new TikzSession().update({ source, context: context.context });
    const drawn = describePicture(snapshot);
    const compiled = await workspace
      .get(TikzPreviewServiceKey)
      .export({ file, source, figureIndex: 0 }, 'pdf');
    expect(compiled.ok ? [] : compiled.problems).toEqual([]);
    if (!compiled.ok) return;
    const pdf = path.join(cache.dir, 'out.pdf');
    await writeFile(pdf, compiled.data);
    const size = /Page size:\s+([\d.]+) x ([\d.]+)/.exec(
      execFileSync('pdfinfo', [pdf], { encoding: 'utf8' }),
    );
    // PDF sizes are in bp, the engine's in TeX points.
    const tex = [Number(size?.[1]) * 1.00375, Number(size?.[2]) * 1.00375];
    // The preview has a border of 2 pt on each side.
    expect(Math.abs(drawn.widthPt - ((tex[0] as number) - 4))).toBeLessThan(0.05 * drawn.widthPt);
    expect(Math.abs(drawn.heightPt - ((tex[1] as number) - 4))).toBeLessThan(0.1 * drawn.heightPt);
    rows.push(
      `${name}: canvas ${drawn.widthPt.toFixed(1)} x ${drawn.heightPt.toFixed(1)} pt, TeX ${tex[0]?.toFixed(1)} x ${tex[1]?.toFixed(1)} pt; ${snapshot.diagnostics.map((d) => d.code).join(' ')}`,
    );
  });

  it('prints the sizes', () => {
    console.log(rows.join('\n'));
    expect(rows.length).toBeGreaterThan(0);
  });
});
