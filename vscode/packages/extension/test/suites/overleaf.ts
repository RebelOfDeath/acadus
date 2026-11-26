import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createTempProject } from '@acadus/core/testing';
import { defineSuite } from '../support/definition';
import { exec, fixturesRoot, hostile } from '../support/projects';

export const suite = defineSuite({
  name: 'overleaf',
  testFile: 'overleaf.test',
  async open() {
    // A bare repository stands in for Overleaf, with a clone ("seed") the suite uses to edit it.
    try {
      await exec('git', ['--version']);
    } catch {
      return undefined;
    }
    const project = await createTempProject(path.join(fixturesRoot, 'tiny-project'), hostile);
    const scratch = await mkdtemp(path.join(os.tmpdir(), 'acadus-vscode-overleaf-'));
    const remote = path.join(scratch, 'remote.git');
    const seed = path.join(scratch, 'seed');
    const identity = ['-c', 'user.name=Tester', '-c', 'user.email=tester@example.test'];
    const git = (cwd: string, ...args: string[]) => exec('git', [...identity, ...args], { cwd });
    await git(scratch, 'init', '-q', '--bare', '-b', 'main', remote);
    await git(scratch, 'clone', '-q', remote, seed);
    await git(seed, 'checkout', '-q', '-b', 'main');
    const manuscript =
      '\\documentclass{article}\n\\begin{document}\nShared text.\n\\end{document}\n';
    await writeFile(path.join(seed, 'main.tex'), manuscript);
    await git(seed, 'add', '-A');
    await git(seed, 'commit', '-q', '-m', 'first');
    await git(seed, 'push', '-q', 'origin', 'main');
    await mkdir(project.resolve('paper'), { recursive: true });
    await writeFile(project.resolve('paper', 'main.tex'), manuscript);
    await mkdir(project.resolve('.vscode'), { recursive: true });
    await writeFile(
      project.resolve('.vscode', 'settings.json'),
      JSON.stringify({
        'acadus.overleaf.remoteUrl': `file://${remote}`,
        'acadus.latex.pdfSync': 'off',
      }),
    );
    process.env['ACADUS_OVERLEAF_SEED'] = seed;
    return { target: project.dir, projects: [project], scratch };
  },
});
