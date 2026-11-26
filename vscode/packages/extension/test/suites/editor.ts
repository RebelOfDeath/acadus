import { defineSuite } from '../support/definition';
import { irisProject } from '../support/projects';

export const suite = defineSuite({
  // The iris example with stand-in producers, for the editor features (E2): hover, lenses, hints, diagnostics,
  // quick fixes, the toggles, Bind as Figure, Declare as artifact, the manifest, auto-regenerate on save.
  name: 'editor',
  testFile: 'editor.test',
  userSettings: { 'acadus.ai.backend': 'none' },
  async open() {
    const project = await irisProject();
    return project && { target: project.dir, projects: [project] };
  },
});
