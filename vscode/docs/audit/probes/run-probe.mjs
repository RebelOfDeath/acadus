// Runs one probe inside a real VS Code window with the extension loaded.
//
//   node docs/audit/probes/run-probe.mjs <projectDir> <probe.ts|probe.js> [settings.json-text]
//
// The probe is bundled with esbuild (external: vscode) and must export `run(): Promise<void>`. It can
// require('vscode'), use `vscode.extensions.getExtension('JetBrains-Research.acadus').exports.shell`, and import
// from '@acadus/core' and '@acadus/core/testing'. Output of the probe goes to stdout of this script. A probe fails by
// throwing. The window uses fresh user-data and extensions folders in the temp dir, so nothing of the real user
// profile, ~/.claude.json or ~/knowledgebase is touched. ACADUS_PROBE_ENV (JSON object) adds environment variables.
import { build } from 'esbuild';
import { runTests } from '@vscode/test-electron';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const [project, probe, userSettings] = process.argv.slice(2);
if (!project || !probe) {
  console.error('usage: run-probe.mjs <projectDir> <probe> [user settings JSON]');
  process.exit(2);
}
const work = await mkdtemp(path.join(os.tmpdir(), 'acadus-probe-'));
const outFile = path.join(work, 'probe.cjs');
await build({
  entryPoints: [path.resolve(probe)],
  outfile: outFile,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['vscode'],
  logLevel: 'error',
  alias: { 'web-tree-sitter': path.join(root, 'node_modules', 'web-tree-sitter', 'web-tree-sitter.cjs') },
});
// The wrapper exports run() for VS Code.
const wrapper = path.join(work, 'index.cjs');
await writeFile(wrapper, `exports.run = () => require(${JSON.stringify(outFile)}).run();\n`);
const userDir = path.join(work, 'user-data', 'User');
await mkdir(userDir, { recursive: true });
await writeFile(path.join(userDir, 'settings.json'), userSettings ?? '{}');
try {
  await runTests({
    vscodeExecutablePath: process.env.ACADUS_VSCODE_PATH ?? '/Applications/Visual Studio Code.app/Contents/MacOS/Code',
    extensionDevelopmentPath: path.join(root, 'packages', 'extension'),
    extensionTestsPath: wrapper,
    extensionTestsEnv: JSON.parse(process.env.ACADUS_PROBE_ENV ?? '{}'),
    launchArgs: [
      project,
      '--disable-extensions',
      '--disable-workspace-trust',
      '--skip-welcome',
      '--skip-release-notes',
      '--user-data-dir', path.join(work, 'user-data'),
      '--extensions-dir', path.join(work, 'extensions'),
    ],
  });
} finally {
  await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
