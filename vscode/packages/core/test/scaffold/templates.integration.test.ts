import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PAPER_TEMPLATES, scaffoldProject } from '../../src';
import { NodeEnvironment, NodeProcessRunner } from '../../src/node';
import { sourceResources } from '../../src/testing';
import { useTempProjects } from '../../src/testing/vitest';
import { createRealWorkspace, GIT_TEST_ENV } from '../helpers/c7Workspace';

// SUP-32: every bundled venue template compiles after scaffolding. Opt-in (needs a TeX distribution):
// `npm run test:tools`. Skips when latexmk is missing or the bundled `latex/acadus.sty` is not in the
// resources folder yet.

const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

const projects = useTempProjects();
const runner = new NodeProcessRunner(new NodeEnvironment({ env: GIT_TEST_ENV }));

async function haveFile(relative: string): Promise<boolean> {
  try {
    await sourceResources().readText(relative);
    return true;
  } catch {
    return false;
  }
}

const latexmk = await runner.findExecutable('latexmk');
const sty = await haveFile('latex/acadus.sty');
const ready = latexmk !== undefined && sty;

describe.skipIf(!ready)('every venue template compiles after scaffolding (needs latexmk)', () => {
  for (const template of PAPER_TEMPLATES.filter((t) => t.id !== 'plain')) {
    it(`${template.displayName}`, async () => {
      const project = await projects.create();
      const { platform } = createRealWorkspace(project.dir, { resources: true });
      await scaffoldProject(platform, project.dir, 'paper', { paperTemplate: template.id });
      // Every template includes `figures/example`, a figure the author supplies: a 1 by 1 PNG stands in.
      await mkdir(path.join(project.dir, 'paper/figures'), { recursive: true });
      await writeFile(path.join(project.dir, 'paper/figures/example.png'), ONE_PIXEL_PNG);
      const result = await runner.run({
        argv: [
          latexmk as string,
          '-pdf',
          '-interaction=nonstopmode',
          '-halt-on-error',
          '-file-line-error',
          'main.tex',
        ],
        cwd: path.join(project.dir, 'paper'),
        timeoutMs: 110_000,
      });
      const log = await readFile(path.join(project.dir, 'paper/main.log'), 'utf8').catch(() => '');
      expect(result.exitCode, `${result.stdout.slice(-1500)}\n${log.slice(-1500)}`).toBe(0);
      expect((await stat(path.join(project.dir, 'paper/main.pdf'))).size).toBeGreaterThan(0);
      expect((await readdir(path.join(project.dir, 'paper'))).includes('main.pdf')).toBe(true);
    });
  }
});

describe.skipIf(ready)('every venue template compiles after scaffolding', () => {
  it.skip('skipped: needs latexmk and the bundled latex/acadus.sty', () => undefined);
});
