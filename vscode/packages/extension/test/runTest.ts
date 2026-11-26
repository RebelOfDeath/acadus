// Starts VS Code with the extension and runs the suites in test/suite/ inside it.
//
// Environment:
//   ACADUS_VSCODE_PATH     use this VS Code executable instead of downloading one
//   ACADUS_VSCODE_VERSION  version to download (default: the minimum from package.json, for example 1.101.0)
import { runTests } from '@vscode/test-electron';
import { createTempProject, type TempProject } from '@acadus/core/testing';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pkg from '../package.json';

const extensionDevelopmentPath = path.resolve(__dirname, '..', '..');
const repoRoot = path.resolve(extensionDevelopmentPath, '..', '..');
const fixturesRoot = path.join(repoRoot, 'packages', 'test-fixtures', 'fixtures');

function minimumVersion(): string {
  return pkg.engines.vscode.replace(/^[^\d]*/, '');
}

async function runSuite(suite: 'active' | 'inactive', workspace: TempProject): Promise<void> {
  const userData = await mkdtemp(path.join(os.tmpdir(), 'acadus-vscode-user-'));
  try {
    const executable = process.env['ACADUS_VSCODE_PATH'];
    console.log(`\n=== suite: ${suite}, workspace: ${workspace.dir}`);
    await runTests({
      ...(executable
        ? { vscodeExecutablePath: executable }
        : { version: process.env['ACADUS_VSCODE_VERSION'] ?? minimumVersion() }),
      cachePath: path.join(repoRoot, '.vscode-test'),
      extensionDevelopmentPath,
      extensionTestsPath: path.join(__dirname, 'suite', 'index.js'),
      extensionTestsEnv: { ACADUS_SUITE: suite },
      launchArgs: [
        workspace.dir,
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
  }
}

async function main(): Promise<void> {
  // The project path has spaces and unicode on purpose.
  const withManifest = await createTempProject(path.join(fixturesRoot, 'tiny-project'), {
    hostileName: true,
  });
  const withoutManifest = await createTempProject(undefined, { hostileName: true });
  try {
    await runSuite('active', withManifest);
    await runSuite('inactive', withoutManifest);
  } finally {
    await withManifest.dispose();
    await withoutManifest.dispose();
  }
}

main().catch((error: unknown) => {
  console.error('Extension integration tests failed:', error);
  process.exit(1);
});
