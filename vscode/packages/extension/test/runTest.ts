// Starts VS Code with the extension and runs the suites in test/suite/ inside it, one window per suite.
//
// Suites (see SUITES below): `active` (a folder with a manifest), `inactive` (a folder without one),
// `multiroot` (a workspace file with several folders), `import` (a PyCharm project), `review` (the review
// editor and the forms in the active project).
//
// Environment:
//   ACADUS_VSCODE_PATH     use this VS Code executable instead of downloading one
//   ACADUS_VSCODE_VERSION  version to download (default: the minimum from package.json, for example 1.101.0)
//   ACADUS_SUITES          comma separated suite names to run (default: all)
import { runTests } from '@vscode/test-electron';
import { createTempProject, type TempProject } from '@acadus/core/testing';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pkg from '../package.json';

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
  open(): Promise<Opened>;
}

/** The project path has spaces and unicode on purpose. */
const hostile = { hostileName: true } as const;

const SUITES: readonly SuiteDefinition[] = [
  {
    name: 'active',
    async open() {
      const project = await createTempProject(path.join(fixturesRoot, 'tiny-project'), hostile);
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
      const tracked = await createTempProject(path.join(fixturesRoot, 'tiny-project'), hostile);
      const plain = await createTempProject(undefined, hostile);
      const extra = await createTempProject(path.join(fixturesRoot, 'tiny-project'), hostile);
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
    name: 'import',
    async open() {
      const project = await createTempProject(path.join(fixturesRoot, 'pycharm-project'), hostile);
      return { target: project.dir, projects: [project] };
    },
  },
];

async function runSuite(definition: SuiteDefinition): Promise<void> {
  const userData = await mkdtemp(path.join(os.tmpdir(), 'acadus-vscode-user-'));
  const opened = await definition.open();
  try {
    const executable = process.env['ACADUS_VSCODE_PATH'];
    console.log(`\n=== suite: ${definition.name}, workspace: ${opened.target}`);
    await runTests({
      ...(executable
        ? { vscodeExecutablePath: executable }
        : { version: process.env['ACADUS_VSCODE_VERSION'] ?? minimumVersion() }),
      cachePath: path.join(repoRoot, '.vscode-test'),
      extensionDevelopmentPath,
      extensionTestsPath: path.join(__dirname, 'suite', 'index.js'),
      extensionTestsEnv: { ACADUS_SUITE: definition.name },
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
