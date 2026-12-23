import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createWorkspace,
  DirectoryResources,
  FileDocuments,
  NodeEnvironment,
  NodeFileSystem,
  NodeProcessRunner,
  registerLatexServices,
  registerTikzServices,
  SystemClock,
  TikzContextServiceKey,
  TikzPreviewServiceKey,
  type PlatformServices,
} from '../../src';
import { createTestWorkspace } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';
import { describePicture, TikzSession } from '../../../tikz-engine/src/index';
import { resources, venueProjects } from './venues';

const temp = useTempProjects();
const rows: string[] = [];

describe('a figure in each venue template and common class', () => {
  it.each(Object.entries(venueProjects()))('%s', async (name, files) => {
    const project = await temp.create(undefined, { files });
    const cache = await temp.create();
    const fs = new NodeFileSystem();
    const base = createTestWorkspace();
    const env = new NodeEnvironment({
      homeDir: cache.dir,
      env: { ...process.env, XDG_CACHE_HOME: cache.dir },
    });
    const platform: PlatformServices = {
      ...base.platform,
      fs,
      documents: new FileDocuments(fs),
      process: new NodeProcessRunner(env),
      env,
      clock: new SystemClock(),
      resources: new DirectoryResources(resources),
    };
    const workspace = createWorkspace({
      root: project.dir,
      platform,
      registrations: [registerLatexServices, registerTikzServices],
    });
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
    await fs.writeFileAtomic(pdf, compiled.data);
    const size = /Page size:\s+([\d.]+) x ([\d.]+)/.exec(
      execFileSync('pdfinfo', [pdf], { encoding: 'utf8' }),
    );
    // PDF sizes are in bp, the engine's in TeX points.
    const tex = [Number(size?.[1]) * 1.00375, Number(size?.[2]) * 1.00375];
    rows.push(
      `${name}: canvas ${drawn.widthPt.toFixed(1)} x ${drawn.heightPt.toFixed(1)} pt, TeX ${tex[0]?.toFixed(1)} x ${tex[1]?.toFixed(1)} pt; ${snapshot.diagnostics.map((d) => d.code).join(' ')}`,
    );
  });

  it('prints the sizes', () => {
    console.log(rows.join('\n'));
    expect(rows.length).toBeGreaterThan(0);
  });
});
