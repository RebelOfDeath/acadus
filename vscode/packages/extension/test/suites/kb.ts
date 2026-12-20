import { execFile } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { createTempProject, FakeAcadusKb } from '@acadus/core/testing';
import { defineSuite } from '../support/definition';
import { fixturesRoot, hostile } from '../support/projects';

const exec = promisify(execFile);

export const suite = defineSuite({
  name: 'kb',
  testFile: 'kb.test',
  async open() {
    // A git repository with one commit, a fake acadus-kb as the knowledge base tool, a worktree folder outside
    // the project, and the fake agent engine as the engine of every role. Everything the suite does with the
    // knowledge base, the trajectory and the implementation flow runs against these stand-ins.
    try {
      await exec('git', ['--version']);
    } catch {
      return undefined;
    }
    const project = await createTempProject(path.join(fixturesRoot, 'tiny-project'), hostile);
    const scratch = await mkdtemp(path.join(os.tmpdir(), 'acadus-vscode-kb-'));
    const toolDir = path.join(scratch, 'tool');
    const fake = await FakeAcadusKb.create(toolDir, { version: '2.0.0' });
    // The scripted acadus-exp of the fixtures lists the experiment `sweep`, so the Experiments view can reveal it.
    // Without it the reveal depends on an acadus-exp installed on the machine, which a CI runner does not have.
    const fakeExp = path.join(scratch, 'acadus-exp');
    await copyFile(path.join(fixturesRoot, 'fake-acadus-exp', 'acadus-exp'), fakeExp);
    await chmod(fakeExp, 0o755);
    await writeFile(
      path.join(scratch, 'experiment-sweep.json'),
      JSON.stringify({ producer: 'existing', statuses: [{ state: 'not-started', counts: {} }] }),
    );
    await mkdir(project.resolve('.vscode'), { recursive: true });
    await writeFile(
      project.resolve('.vscode', 'settings.json'),
      JSON.stringify({
        'acadus.runner.kind': 'acadus-exp',
        'acadus.runner.acadusExpExecutable': fakeExp,
        'acadus.knowledgeBase.executablePath': fake.executable,
        'acadus.implementation.worktreeRoot': path.join(scratch, 'worktrees'),
        'acadus.latex.pdfSync': 'off',
        // An entry of the person's own, which Set Up must keep when it adds the exclusion of .acadus-kb/.
        'search.exclude': { '**/node_modules': true },
      }),
    );
    await writeFile(
      project.resolve('.acadus', 'manifest.yaml'),
      [
        'version: 1',
        'producers:',
        '  - id: existing',
        '    script: scripts/existing.py',
        '    artifacts:',
        '      - {id: e, kind: value, path: out/e.json, selector: "$.e"}',
        '',
      ].join('\n'),
    );
    await writeFile(
      project.resolve('.acadus', 'acadus.conf'),
      'acadus.agents.default-engine = "fake"\n',
    );
    await mkdir(project.resolve('scripts'), { recursive: true });
    await writeFile(project.resolve('scripts', 'existing.py'), "print('existing')\n");
    await writeFile(
      project.resolve('.gitignore'),
      '.acadus/runs/\n.acadus/agent-jobs/\n.acadus/graph.json\n.acadus/latex-state.json\nliterature/\n',
    );
    const identity = ['-c', 'user.name=Tester', '-c', 'user.email=tester@example.test'];
    const git = (...args: string[]) => exec('git', [...identity, ...args], { cwd: project.dir });
    await git('init', '-q', '-b', 'main');
    await git('config', 'user.name', 'Tester');
    await git('config', 'user.email', 'tester@example.test');
    await git('add', '-A');
    await git('commit', '-q', '-m', 'Start the project');
    process.env['ACADUS_FAKE_KB_DIR'] = toolDir;
    return { target: project.dir, projects: [project], scratch };
  },
});
