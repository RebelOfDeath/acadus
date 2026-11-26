import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createTempProject } from '@acadus/core/testing';
import { defineSuite } from '../support/definition';
import { fixturesRoot, hostile, withPdf } from '../support/projects';

export const suite = defineSuite({
  name: 'multiroot',
  testFile: 'multiroot.test',
  async open() {
    // Two folders: one with a manifest and one without. The suite adds and removes more folders.
    const tracked = await withPdf(
      await createTempProject(path.join(fixturesRoot, 'tiny-project'), hostile),
    );
    const plain = await createTempProject(undefined, hostile);
    const extra = await withPdf(
      await createTempProject(path.join(fixturesRoot, 'tiny-project'), hostile),
    );
    const scratch = await mkdtemp(path.join(os.tmpdir(), 'acadus-vscode-workspace-'));
    const file = path.join(scratch, 'acadus.code-workspace');
    await writeFile(
      file,
      JSON.stringify({ folders: [{ path: tracked.dir }, { path: plain.dir }] }, null, 2),
    );
    // The third folder is only created here; the suite adds it by path from ACADUS_EXTRA_FOLDER.
    process.env['ACADUS_EXTRA_FOLDER'] = extra.dir;
    return { target: file, projects: [tracked, plain, extra], scratch };
  },
});
