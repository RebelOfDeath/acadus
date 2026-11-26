import { chmod, copyFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createTempProject } from '@acadus/core/testing';
import { defineSuite } from '../support/definition';
import { exec, fixturesRoot, hostile, withPdf } from '../support/projects';

export const suite = defineSuite({
  name: 'exp',
  testFile: 'exp.test',
  async open() {
    // The scripted acadus-exp of the fixtures (a Python 3 script) stands in for the real one, with two valid
    // targets and one run that was left in flight before the window opens.
    try {
      await exec('python3', ['--version']);
    } catch {
      return undefined;
    }
    const project = await withPdf(
      await createTempProject(path.join(fixturesRoot, 'tiny-project'), hostile),
    );
    const scratch = await mkdtemp(path.join(os.tmpdir(), 'acadus-vscode-fake-exp-'));
    const fake = path.join(scratch, 'acadus-exp');
    await copyFile(path.join(fixturesRoot, 'fake-acadus-exp', 'acadus-exp'), fake);
    await chmod(fake, 0o755);
    const target = (name: string, host: string, isDefault: boolean, valid = true) => ({
      name,
      valid,
      default: isDefault,
      layers: {},
      problems: valid
        ? []
        : [{ severity: 'error', message: 'unknown host', scope: name, field: 'host' }],
      summary: { host, scheduler: 'direct', env: 'venv' },
    });
    await writeFile(
      path.join(scratch, 'targets.json'),
      JSON.stringify({
        status: 'success',
        default: 'laptop',
        layers: [],
        problems: [],
        errors: 1,
        warnings: 0,
        targets: [
          target('laptop', 'local', true),
          target('box', 'gpu-box', false),
          target('bad', 'weird', false, false),
        ],
      }),
    );
    await exec(fake, ['--project', project.dir, 'run', 'summary', '--detach']);
    await mkdir(project.resolve('.vscode'), { recursive: true });
    await writeFile(
      project.resolve('.vscode', 'settings.json'),
      JSON.stringify({
        'acadus.runner.kind': 'acadus-exp',
        'acadus.runner.acadusExpExecutable': fake,
        'acadus.latex.pdfSync': 'off',
      }),
    );
    process.env['ACADUS_FAKE_EXP_DIR'] = scratch;
    return { target: project.dir, projects: [project], scratch };
  },
});
