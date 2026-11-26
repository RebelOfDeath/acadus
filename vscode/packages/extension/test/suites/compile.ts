import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createTempProject } from '@acadus/core/testing';
import { defineSuite } from '../support/definition';
import { fixturesRoot, hostile } from '../support/projects';

export const suite = defineSuite({
  name: 'compile',
  testFile: 'compile.test',
  async open() {
    // A manuscript with an undefined control sequence, so the compile reports a diagnostic with a line.
    const project = await createTempProject(path.join(fixturesRoot, 'tiny-project'), hostile);
    await writeFile(
      project.resolve('main.tex'),
      [
        '\\documentclass{article}',
        '\\begin{document}',
        'First line is fine.',
        'Second line breaks \\undefinedmacro here.',
        '\\end{document}',
        '',
      ].join('\n'),
    );
    await mkdir(project.resolve('.vscode'), { recursive: true });
    await writeFile(
      project.resolve('.vscode', 'settings.json'),
      JSON.stringify({ 'acadus.latex.pdfSync': 'off' }),
    );
    return { target: project.dir, projects: [project] };
  },
});
