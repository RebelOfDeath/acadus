import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createTempProject } from '@acadus/core/testing';
import { defineSuite } from '../support/definition';
import { FAKE_EDA, FAKE_TRAIN, hostile, pluginCheckout } from '../support/projects';

export const suite = defineSuite({
  name: 'iris',
  testFile: 'iris.test',
  userSettings: { 'acadus.ai.backend': 'none' },
  async open() {
    const plugin = await pluginCheckout();
    if (!plugin) return undefined;
    const project = await createTempProject(
      path.join(plugin, 'examples', 'iris-classification'),
      hostile,
    );
    await writeFile(project.resolve('scripts', 'eda.py'), FAKE_EDA);
    await writeFile(project.resolve('scripts', 'train.py'), FAKE_TRAIN);
    await mkdir(project.resolve('.vscode'), { recursive: true });
    await writeFile(
      project.resolve('.vscode', 'settings.json'),
      JSON.stringify({ 'acadus.runner.kind': 'built-in', 'acadus.latex.pdfSync': 'off' }),
    );
    return { target: project.dir, projects: [project] };
  },
});
