import path from 'node:path';
import { createTempProject } from '@acadus/core/testing';
import { defineSuite } from '../support/definition';
import { fixturesRoot, hostile } from '../support/projects';

export const suite = defineSuite({
  name: 'tikz',
  testFile: 'tikz.test',
  userSettings: { 'acadus.ai.backend': 'none' },
  async open() {
    // The suite writes its own diagrams into the project.
    const project = await createTempProject(path.join(fixturesRoot, 'tiny-project'), hostile);
    return { target: project.dir, projects: [project] };
  },
});
