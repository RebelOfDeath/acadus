// Starts VS Code with the extension and runs the suites in test/suite/ inside it, one window per suite.
//
// Suites (see SUITES below): `active` (a folder with a manifest), `inactive` (a folder without one),
// `multiroot` (a workspace file with several folders), `import` (a PyCharm project), `review` (the review
// editor and the forms in the active project), `views` (the sidebar views over fake services, in the iris example),
// `viewcommands` (the commands of the views in the real extension).
//
// Environment:
//   ACADUS_VSCODE_PATH     use this VS Code executable instead of downloading one
//   ACADUS_VSCODE_VERSION  version to download (default: the minimum from package.json, for example 1.101.0)
//   ACADUS_SUITES          comma separated suite names to run (default: all)
import { runTests } from '@vscode/test-electron';
import { createTempProject, type TempProject } from '@acadus/core/testing';
import { execFile } from 'node:child_process';
import { access, chmod, copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import pkg from '../package.json';

const exec = promisify(execFile);

const extensionDevelopmentPath = path.resolve(__dirname, '..', '..');
const repoRoot = path.resolve(extensionDevelopmentPath, '..', '..');
const fixturesRoot = path.join(repoRoot, 'packages', 'test-fixtures', 'fixtures');

function minimumVersion(): string {
  return pkg.engines.vscode.replace(/^[^\d]*/, '');
}

/** What a suite opens: the argument that goes to VS Code, and the temporary projects to remove afterwards. */
interface Opened {
  readonly target: string;
  readonly projects: readonly TempProject[];
  readonly scratch?: string;
}

interface SuiteDefinition {
  readonly name: string;
  /** Returns `undefined` when the suite cannot run on this machine (it is skipped with a note). */
  open(): Promise<Opened | undefined>;
  /** Written to the user settings of the test window (settings that a folder cannot hold). */
  readonly userSettings?: Record<string, unknown>;
  /** Environment variables of the test window. */
  readonly env?: Record<string, string>;
  /** Run the views harness (test/views-harness) instead of the extension. See scripts/prepare-views-harness.mjs. */
  readonly harness?: boolean;
}

/** The checkout of the Kotlin plugin, which holds the example projects. `ACADUS_PLUGIN_PATH` overrides the search. */
async function pluginCheckout(): Promise<string | undefined> {
  const candidates = [
    process.env['ACADUS_PLUGIN_PATH'],
    path.resolve(repoRoot, '..', 'acadus-plugin'),
    path.resolve(repoRoot, '..', '..', '..', 'acadus-plugin'),
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      await access(
        path.join(candidate, 'examples', 'iris-classification', '.acadus', 'manifest.yaml'),
      );
      return candidate;
    } catch {
      // try the next one
    }
  }
  return undefined;
}

/** Python scripts that stand in for the example's producers: the same outputs, no numpy or matplotlib. */
const FAKE_EDA = `import json, os
os.makedirs("results", exist_ok=True)
with open("results/eda_summary.json", "w") as f:
    json.dump({"n_samples": 150, "count_setosa": 50, "count_versicolor": 50, "count_virginica": 50,
               "petal_length_mean": 3.758, "petal_length_std": 1.765, "sepal_width_mean": 3.057,
               "sepal_width_std": 0.436, "petal_corr": 0.963}, f)
`;
const FAKE_TRAIN = `import json, os
os.makedirs("results", exist_ok=True)
with open("results/metrics.json", "w") as f:
    json.dump({"accuracy": 0.9333, "f1_macro": 0.9331, "precision_macro": 0.9402, "recall_macro": 0.9333,
               "best_hidden_size": 16, "best_learning_rate": 0.01, "best_alpha": 0.001, "n_train": 105,
               "n_test": 45, "n_features": 4, "n_classes": 3, "n_configs_searched": 27, "max_epochs": 200}, f)
`;

/**
 * A project whose manuscript already has a PDF, so the compile that Acadus runs at startup when the PDF is
 * missing does not start in suites that are about something else.
 */
async function withPdf(project: TempProject): Promise<TempProject> {
  await writeFile(project.resolve('main.pdf'), '%PDF-1.4\n');
  return project;
}

/** The project path has spaces and unicode on purpose. */
const hostile = { hostileName: true } as const;

const SUITES: readonly SuiteDefinition[] = [
  {
    name: 'active',
    async open() {
      const project = await withPdf(
        await createTempProject(path.join(fixturesRoot, 'tiny-project'), hostile),
      );
      return { target: project.dir, projects: [project] };
    },
  },
  {
    name: 'inactive',
    async open() {
      const project = await createTempProject(undefined, hostile);
      return { target: project.dir, projects: [project] };
    },
  },
  {
    name: 'multiroot',
    async open() {
      // Two folders: one with a manifest and one without. The suite adds and removes more folders.
      const tracked = await withPdf(
        await createTempProject(path.join(fixturesRoot, 'tiny-project'), hostile),
      );
      const plain = await createTempProject(undefined, hostile);
      const extra = await withPdf(
        await createTempProject(path.join(fixturesRoot, 'tiny-project'), hostile),
      );
      const scratch = await mkdtemp(path.join(os.tmpdir(), 'acadus-vscode-workspace-'));
      const file = path.join(scratch, 'acadus.code-workspace');
      await writeFile(
        file,
        JSON.stringify({ folders: [{ path: tracked.dir }, { path: plain.dir }] }, null, 2),
      );
      // The third folder is only created here; the suite adds it by path from ACADUS_EXTRA_FOLDER.
      process.env['ACADUS_EXTRA_FOLDER'] = extra.dir;
      return { target: file, projects: [tracked, plain, extra], scratch };
    },
  },
  {
    name: 'review',
    async open() {
      const project = await createTempProject(path.join(fixturesRoot, 'tiny-project'), hostile);
      return { target: project.dir, projects: [project] };
    },
  },
  {
    name: 'compile',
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
  },
  {
    name: 'exp',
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
  },
  {
    name: 'slowscan',
    // The first file system stats of the folder scan take 3 seconds, as on a cold disk or a remote workspace.
    env: { ACADUS_TEST_SCAN_DELAY_MS: '3000' },
    async open() {
      const project = await withPdf(
        await createTempProject(path.join(fixturesRoot, 'tiny-project'), hostile),
      );
      return { target: project.dir, projects: [project] };
    },
  },
  {
    name: 'startup',
    async open() {
      // A valid manuscript without a PDF and with the default PDF sync mode: Acadus compiles it at startup.
      const project = await createTempProject(path.join(fixturesRoot, 'tiny-project'), hostile);
      await writeFile(
        project.resolve('main.tex'),
        '\\documentclass{article}\n\\begin{document}\nHello.\n\\end{document}\n',
      );
      return { target: project.dir, projects: [project] };
    },
  },
  {
    name: 'overleaf',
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
  },
  {
    name: 'iris',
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
  },
  {
    name: 'pdf',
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
  },
  {
    name: 'viewcommands',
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
  },
  {
    name: 'views',
    harness: true,
    async open() {
      const plugin = await pluginCheckout();
      if (!plugin) return undefined;
      const project = await createTempProject(
        path.join(plugin, 'examples', 'iris-classification'),
        hostile,
      );
      // Run records for the Runs view: one that finished, one that failed with an error file, one still running.
      await mkdir(project.resolve('.acadus', 'runs'), { recursive: true });
      const record = (id: string, extra: Record<string, unknown>) =>
        writeFile(
          project.resolve('.acadus', 'runs', `${id}.json`),
          JSON.stringify({
            schema_version: 2,
            run_id: id,
            producer_id: 'train',
            runner: 'built-in',
            state_history: [],
            script: 'scripts/train.py',
            ...extra,
          }),
        );
      await record('train-ok', {
        state: 'finished',
        timestamp: '2026-11-26T10:00:00Z',
        exit_code: 0,
        duration_ms: 900,
      });
      await record('train-bad', {
        state: 'failed',
        timestamp: '2026-11-26T11:00:00Z',
        exit_code: 2,
        duration_ms: 400,
        stderr_file: 'train-bad.err',
      });
      await writeFile(
        project.resolve('.acadus', 'runs', 'train-bad.err'),
        'Traceback: it failed\n',
      );
      await record('train-live', {
        state: 'running',
        runner: 'acadus-exp',
        timestamp: '2026-11-26T12:00:00Z',
      });
      return { target: project.dir, projects: [project] };
    },
  },
  {
    name: 'import',
    async open() {
      const project = await withPdf(
        await createTempProject(path.join(fixturesRoot, 'pycharm-project'), hostile),
      );
      return { target: project.dir, projects: [project] };
    },
  },
];

/** The views harness as an extension folder (see scripts/prepare-views-harness.mjs). */
async function prepareHarness(): Promise<string> {
  const { stdout } = await exec(process.execPath, [
    path.join(repoRoot, 'scripts', 'prepare-views-harness.mjs'),
  ]);
  return stdout.trim().split('\n').at(-1) ?? '';
}

async function runSuite(definition: SuiteDefinition): Promise<void> {
  const userData = await mkdtemp(path.join(os.tmpdir(), 'acadus-vscode-user-'));
  const opened = await definition.open();
  if (!opened) {
    console.log(`\n=== suite: ${definition.name} skipped (its inputs are not on this machine)`);
    await rm(userData, { recursive: true, force: true });
    return;
  }
  if (definition.userSettings) {
    const userDir = path.join(userData, 'user-data', 'User');
    await mkdir(userDir, { recursive: true });
    await writeFile(path.join(userDir, 'settings.json'), JSON.stringify(definition.userSettings));
  }
  try {
    const executable = process.env['ACADUS_VSCODE_PATH'];
    console.log(`\n=== suite: ${definition.name}, workspace: ${opened.target}`);
    await runTests({
      ...(executable
        ? { vscodeExecutablePath: executable }
        : { version: process.env['ACADUS_VSCODE_VERSION'] ?? minimumVersion() }),
      cachePath: path.join(repoRoot, '.vscode-test'),
      extensionDevelopmentPath: definition.harness
        ? await prepareHarness()
        : extensionDevelopmentPath,
      extensionTestsPath: path.join(__dirname, 'suite', 'index.js'),
      extensionTestsEnv: {
        ACADUS_SUITE: definition.name,
        ...definition.env,
        ...(definition.harness ? { ACADUS_HARNESS_PROJECT: opened.target } : {}),
      },
      launchArgs: [
        opened.target,
        '--disable-extensions',
        '--disable-workspace-trust',
        '--skip-welcome',
        '--skip-release-notes',
        '--user-data-dir',
        path.join(userData, 'user-data'),
        '--extensions-dir',
        path.join(userData, 'extensions'),
      ],
    });
  } finally {
    await rm(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    for (const project of opened.projects) await project.dispose();
    if (opened.scratch) await rm(opened.scratch, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const wanted = process.env['ACADUS_SUITES']?.split(',').map((name) => name.trim());
  for (const definition of SUITES) {
    if (wanted && !wanted.includes(definition.name)) continue;
    await runSuite(definition);
  }
}

main().catch((error: unknown) => {
  console.error('Extension integration tests failed:', error);
  process.exit(1);
});
