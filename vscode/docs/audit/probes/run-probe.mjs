// Runs one probe inside a real VS Code window with the extension loaded.
//
//   node docs/audit/probes/run-probe.mjs <projectDir> <probe.ts|probe.js> [settings.json-text]
//
// The probe is bundled with esbuild (external: vscode) and must export `run(): Promise<void>`. It can
// require('vscode'), use `vscode.extensions.getExtension('JetBrains-Research.acadus').exports.shell`, and import
// from '@acadus/core' and '@acadus/core/testing'. Output of the probe goes to stdout of this script. A probe fails by
// throwing. The window uses fresh user-data and extensions folders in the temp dir, so nothing of the real user
// profile, ~/.claude.json or ~/knowledgebase is touched. See the safety block below: user settings are merged with safe
// ones (claude and codex paths nonexistent, AI backend off, every role on the fake engine) that always win. ACADUS_PROBE_ENV (JSON object) adds environment variables.
import { build } from 'esbuild';
import { runTests } from '@vscode/test-electron';
import { mkdtemp, mkdir, writeFile, readFile, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const [project, probe, userSettings] = process.argv.slice(2);
if (!project || !probe) {
  console.error('usage: run-probe.mjs <projectDir> <probe> [user settings JSON]');
  process.exit(2);
}
// Safety: a probe never runs on a project outside the temp folder, and every run gets the same safe settings, so no
// probe can reach a real model. claude, codex and the citation checker point to nonexistent programs, the AI backend
// is off, and every agent role names the fake engine (a probe registers it from @acadus/core/testing; when it does
// not, a job fails with "not installed" and calls nothing).
const projectReal = await realpath(project);
const tempReal = await realpath(os.tmpdir());
if (!projectReal.startsWith(tempReal + path.sep)) {
  console.error(`refusing to run on ${projectReal}: probes run on temporary copies under ${tempReal} only`);
  process.exit(2);
}
const NO_PROGRAMS = {
  'acadus.agents.claudeCli.executablePath': '/nonexistent/claude',
  'acadus.agents.codex.executablePath': '/nonexistent/codex',
  'acadus.citations.claudeExecutablePath': '/nonexistent/claude',
};
const FAKE_ROLES = Object.fromEntries(
  ['rewrite', 'citation-check', 'template-migration', 'plan', 'implement', 'health-check'].map((r) => [r, { engine: 'fake' }]),
);
const SAFE_USER = {
  ...NO_PROGRAMS,
  'acadus.ai.backend': 'none',
  'acadus.agents.roles': FAKE_ROLES,
};
// The folder's own settings win over the user's for the program paths, so they are overwritten in the temp copy too.
const folderSettings = path.join(projectReal, '.vscode', 'settings.json');
let folder = {};
try {
  folder = JSON.parse(await readFile(folderSettings, 'utf8'));
} catch {
  folder = {};
}
await mkdir(path.dirname(folderSettings), { recursive: true });
await writeFile(folderSettings, JSON.stringify({ ...folder, ...NO_PROGRAMS }, null, 2));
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
await writeFile(path.join(userDir, 'settings.json'), JSON.stringify({ ...JSON.parse(userSettings ?? '{}'), ...SAFE_USER }));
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
