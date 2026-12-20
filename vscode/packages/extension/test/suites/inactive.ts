import { createTempProject } from '@acadus/core/testing';
import { defineSuite } from '../support/definition';
import { hostile } from '../support/projects';

export const suite = defineSuite({
  name: 'inactive',
  testFile: 'inactive.test',
  async open() {
    const project = await createTempProject(undefined, hostile);
    return { target: project.dir, projects: [project] };
  },
});
