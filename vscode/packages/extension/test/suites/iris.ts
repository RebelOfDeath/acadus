import { defineSuite } from '../support/definition';
import { irisProject } from '../support/projects';

export const suite = defineSuite({
  name: 'iris',
  testFile: 'iris.test',
  userSettings: { 'acadus.ai.backend': 'none' },
  async open() {
    const project = await irisProject();
    return project && { target: project.dir, projects: [project] };
  },
});
