import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createTempProject } from '@acadus/core/testing';
import { defineSuite } from '../support/definition';
import { fixturesRoot, hostile } from '../support/projects';

export const suite = defineSuite({
  name: 'startup',
  testFile: 'startup.test',
  async open() {
    // A valid manuscript without a PDF and with the default PDF sync mode: Acadus compiles it at startup.
    const project = await createTempProject(path.join(fixturesRoot, 'tiny-project'), hostile);
    await writeFile(
      project.resolve('main.tex'),
      '\\documentclass{article}\n\\begin{document}\nHello.\n\\end{document}\n',
    );
    return { target: project.dir, projects: [project] };
  },
});
