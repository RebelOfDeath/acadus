import path from 'node:path';
import { createTempProject } from '@acadus/core/testing';
import { defineSuite } from '../support/definition';
import { fixturesRoot, hostile, withPdf } from '../support/projects';

export const suite = defineSuite({
  name: 'slowscan',
  testFile: 'slowscan.test',
  // The first file system stats of the folder scan take 3 seconds, as on a cold disk or a remote workspace.
  env: { ACADUS_TEST_SCAN_DELAY_MS: '3000' },
  async open() {
    const project = await withPdf(
      await createTempProject(path.join(fixturesRoot, 'tiny-project'), hostile),
    );
    return { target: project.dir, projects: [project] };
  },
});
