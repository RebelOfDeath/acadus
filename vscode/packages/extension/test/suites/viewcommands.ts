import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createTempProject } from '@acadus/core/testing';
import { defineSuite } from '../support/definition';
import { hostile, pluginCheckout } from '../support/projects';

export const suite = defineSuite({
  name: 'viewcommands',
  testFile: 'viewCommands.test',
  userSettings: { 'acadus.ai.backend': 'none' },
  async open() {
    // The real extension over the iris example: the commands of the views through the shell's registry.
    const plugin = await pluginCheckout();
    if (!plugin) return undefined;
    const project = await createTempProject(
      path.join(plugin, 'examples', 'iris-classification'),
      hostile,
    );
    await mkdir(project.resolve('.vscode'), { recursive: true });
    await writeFile(
      project.resolve('.vscode', 'settings.json'),
      JSON.stringify({ 'acadus.runner.kind': 'built-in', 'acadus.latex.pdfSync': 'off' }),
    );
    return { target: project.dir, projects: [project] };
  },
});
