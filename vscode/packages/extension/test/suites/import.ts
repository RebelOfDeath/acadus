import path from 'node:path';
import { createTempProject } from '@acadus/core/testing';
import { defineSuite } from '../support/definition';
import { fixturesRoot, hostile, withPdf } from '../support/projects';

export const suite = defineSuite({
  name: 'import',
  testFile: 'importSettings.test',
  async open() {
    const project = await withPdf(
      await createTempProject(path.join(fixturesRoot, 'pycharm-project'), hostile),
    );
    return { target: project.dir, projects: [project] };
  },
});
