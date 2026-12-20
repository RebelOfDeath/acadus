import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createTempProject } from '@acadus/core/testing';
import { defineSuite } from '../support/definition';
import { exec, hostile, pluginCheckout } from '../support/projects';

export const suite = defineSuite({
  name: 'pdf',
  testFile: 'pdfViewer.test',
  userSettings: { 'acadus.ai.backend': 'none' },
  async open() {
    // The iris example with its paper compiled by the real latexmk, so the viewer has a PDF with SyncTeX data. The PDF
    // sync mode is off: the suite compiles when it wants to.
    const plugin = await pluginCheckout();
    if (!plugin) return undefined;
    try {
      await exec('latexmk', ['-v']);
      await exec('synctex', ['help']);
    } catch {
      return undefined;
    }
    const project = await createTempProject(
      path.join(plugin, 'examples', 'iris-classification'),
      hostile,
    );
    await rm(project.resolve('paper', 'main.pdf'), { force: true });
    await exec(
      'latexmk',
      ['-pdf', '-synctex=1', '-interaction=nonstopmode', '-file-line-error', 'main.tex'],
      { cwd: project.resolve('paper') },
    );
    await mkdir(project.resolve('.vscode'), { recursive: true });
    await writeFile(
      project.resolve('.vscode', 'settings.json'),
      JSON.stringify({ 'acadus.latex.pdfSync': 'off' }),
    );
    return { target: project.dir, projects: [project] };
  },
});
