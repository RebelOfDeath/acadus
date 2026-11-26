// Starts VS Code with the extension and runs the suites of test/suites/ inside it, one window per suite.
//
// A suite is one file in test/suites/ that exports its definition as `suite` (see support/definition.ts):
// the window it opens, its settings and the mocha file that runs in it. This runner collects the compiled
// files of that folder, so a new suite is one new file and nothing here changes.
//
// Environment:
//   ACADUS_VSCODE_PATH     use this VS Code executable instead of downloading one
//   ACADUS_VSCODE_VERSION  version to download (default: the minimum from package.json, for example 1.101.0)
//   ACADUS_SUITES          comma separated suite names to run (default: all)
import { runTests } from '@vscode/test-electron';
import { readdirSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pkg from '../package.json';
import type { SuiteDefinition } from './support/definition';
import { exec, repoRoot } from './support/projects';

const extensionDevelopmentPath = path.join(repoRoot, 'packages', 'extension');

function minimumVersion(): string {
  return pkg.engines.vscode.replace(/^[^\d]*/, '');
}

/** The suites: every compiled file in `suites/` next to this one whose name does not start with `_`. */
function collectSuites(): SuiteDefinition[] {
  const dir = path.join(__dirname, 'suites');
  const found: SuiteDefinition[] = [];
  for (const file of readdirSync(dir).sort()) {
    if (!file.endsWith('.js') || file.startsWith('_')) continue;
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- the suites are compiled CommonJS files found at run time
    const loaded = require(path.join(dir, file)) as { suite?: SuiteDefinition };
    if (!loaded.suite) throw new Error(`test/suites/${file} does not export \`suite\`.`);
    found.push(loaded.suite);
  }
  const names = found.map((suite) => suite.name);
  const repeated = names.filter((name, index) => names.indexOf(name) !== index);
  if (repeated.length > 0) throw new Error(`Two suites are named ${repeated.join(', ')}.`);
  return found;
}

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
        ACADUS_SUITE_FILE: `${definition.testFile}.js`,
        ...definition.env,
        ...(definition.harness ? { ACADUS_HARNESS_PROJECT: opened.target } : {}),
        // No window may reach a real model (docs/agent-brief.md, "Never reach a real model")
        ACADUS_FORBID_REAL_ENGINES: '1',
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
  const suites = collectSuites();
  if (wanted) {
    const unknown = wanted.filter((name) => !suites.some((suite) => suite.name === name));
    if (unknown.length > 0) {
      throw new Error(
        `Unknown suite ${unknown.join(', ')}. Known: ${suites.map((s) => s.name).join(', ')}.`,
      );
    }
  }
  // Every selected suite runs, so one failure does not hide the suites after it. The run fails at the end.
  const passed: string[] = [];
  const failed: { name: string; error: unknown }[] = [];
  for (const definition of suites) {
    if (wanted && !wanted.includes(definition.name)) continue;
    try {
      await runSuite(definition);
      passed.push(definition.name);
    } catch (error) {
      console.error(`\n=== suite: ${definition.name} FAILED:`, error);
      failed.push({ name: definition.name, error });
    }
  }
  console.log(`\n=== summary: ${passed.length} suite(s) passed, ${failed.length} failed`);
  if (passed.length > 0) console.log(`passed: ${passed.join(', ')}`);
  if (failed.length > 0) {
    console.log(`failed: ${failed.map((entry) => entry.name).join(', ')}`);
    throw new Error(`Suites failed: ${failed.map((entry) => entry.name).join(', ')}.`);
  }
}

main().catch((error: unknown) => {
  console.error('Extension integration tests failed:', error);
  process.exit(1);
});
