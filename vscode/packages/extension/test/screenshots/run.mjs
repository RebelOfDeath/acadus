#!/usr/bin/env node
// Takes the screenshots of the review editor and the forms in VS Code with the light, dark and high
// contrast themes. It bundles the dev extension in this folder (extension.ts), starts VS Code with it,
// attaches over the DevTools protocol, and photographs the window each time the extension writes a
// `shot:<name>` marker. Based on the approach in docs/spikes/pdf-viewer.md.
//
//   npm run build                                   (the webviews must be built)
//   node packages/extension/test/screenshots/run.mjs [--theme light|dark|hc|all] [--only a,b] [--out docs/screenshots/review]
//
// Needs the `code` binary (VSCODE_BIN overrides the macOS default) and playwright-core.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout } from 'node:timers';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const here = import.meta.dirname;
const extensionRoot = path.resolve(here, '..', '..');
const repoRoot = path.resolve(extensionRoot, '..', '..');
const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const at = argv.indexOf(`--${name}`);
  return at >= 0 && argv[at + 1] && !argv[at + 1].startsWith('--') ? argv[at + 1] : fallback;
};
const themes = {
  light: 'Default Light Modern',
  dark: 'Default Dark Modern',
  hc: 'Default High Contrast',
};
const selected = arg('theme', 'all') === 'all' ? Object.keys(themes) : [arg('theme', 'all')];
const only = arg('only', '');
const outDir = path.resolve(arg('out', path.join(repoRoot, 'docs', 'screenshots', 'review')));
const bin = process.env.VSCODE_BIN ?? '/Applications/Visual Studio Code.app/Contents/MacOS/Code';
mkdirSync(outDir, { recursive: true });

// Short paths: the IPC socket in the user data directory is limited to about 100 characters.
const scratch = mkdtempSync(path.join(tmpdir(), 'acs-'));
const devExtension = path.join(scratch, 'dev');
mkdirSync(devExtension, { recursive: true });

const manifest = JSON.parse(readFileSync(path.join(extensionRoot, 'package.json'), 'utf8'));
const fragments = ['review', 'forms']
  .map((name) => path.join(extensionRoot, 'contributions', `${name}.json`))
  .filter((file) => existsSync(file))
  .map((file) => JSON.parse(readFileSync(file, 'utf8')));
const contributes = { commands: [], menus: {}, keybindings: [] };
for (const fragment of fragments) {
  contributes.commands.push(...(fragment.commands ?? []));
  contributes.keybindings.push(...(fragment.keybindings ?? []));
  for (const [menu, items] of Object.entries(fragment.menus ?? {})) {
    contributes.menus[menu] = [...(contributes.menus[menu] ?? []), ...items];
  }
}
writeFileSync(
  path.join(devExtension, 'package.json'),
  JSON.stringify({
    name: 'acadus-shots',
    publisher: 'acadus',
    version: '0.0.0',
    engines: { vscode: manifest.engines.vscode },
    main: './extension.js',
    activationEvents: ['onStartupFinished'],
    contributes,
  }),
);
// The webviews load their script and styles from media/webview of the dev extension.
await build({
  entryPoints: [path.join(here, 'extension.ts')],
  outfile: path.join(devExtension, 'extension.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['vscode'],
  logLevel: 'error',
});
const media = path.join(extensionRoot, 'media');
function copyFolder(from, to) {
  // cp -R keeps this free of an extra dependency.
  return new Promise((resolve, reject) => {
    const cp = spawn('cp', ['-R', from, to], { stdio: 'inherit' });
    cp.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`cp failed with ${code}`))));
  });
}
await copyFolder(media, path.join(devExtension, 'media'));

async function freePort() {
  return new Promise((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function runTheme(theme) {
  const run = mkdtempSync(path.join(scratch, 'r-'));
  const userData = path.join(run, 'ud');
  const extensions = path.join(run, 'ext');
  const workspace = path.join(run, 'ws');
  const shotsDir = path.join(run, 'shots');
  for (const dir of [path.join(userData, 'User'), extensions, workspace, shotsDir])
    mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(userData, 'User', 'settings.json'),
    JSON.stringify({
      'workbench.colorTheme': themes[theme],
      'workbench.startupEditor': 'none',
      'workbench.tips.enabled': false,
      'workbench.activityBar.location': 'hidden',
      'workbench.statusBar.visible': false,
      'workbench.layoutControl.enabled': false,
      'workbench.editor.showTabs': 'multiple',
      'window.commandCenter': false,
      'window.menuBarVisibility': 'hidden',
      'window.restoreWindows': 'none',
      'workbench.secondarySideBar.defaultVisibility': 'hidden',
      'workbench.panel.showLabels': false,
      'chat.disableAIFeatures': true,
      'update.mode': 'none',
      'telemetry.telemetryLevel': 'off',
      'extensions.ignoreRecommendations': true,
      'security.workspace.trust.enabled': false,
      'editor.minimap.enabled': false,
      'window.zoomLevel': 0,
    }),
  );
  const port = await freePort();
  const events = path.join(run, 'events.jsonl');
  const child = spawn(
    bin,
    [
      `--extensionDevelopmentPath=${devExtension}`,
      `--user-data-dir=${userData}`,
      `--extensions-dir=${extensions}`,
      `--remote-debugging-port=${port}`,
      '--new-window',
      '--skip-welcome',
      '--skip-release-notes',
      '--disable-workspace-trust',
      workspace,
    ],
    {
      env: {
        ...process.env,
        ACADUS_SHOT_DIR: run,
        ACADUS_SHOT_ONLY: only,
        ACADUS_FORBID_REAL_ENGINES: '1',
      },
      stdio: 'ignore',
    },
  );
  let browser;
  for (let i = 0; i < 100 && !browser; i++) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  if (!browser) throw new Error('could not attach to VS Code');
  let page;
  for (let i = 0; i < 100 && !page; i++) {
    page = browser.contexts()[0]?.pages()[0];
    if (!page) await new Promise((r) => setTimeout(r, 300));
  }
  page.on('console', (m) =>
    appendFileSync(path.join(run, 'console.log'), `[${m.type()}] ${m.text()}\n`),
  );
  let seen = 0;
  let done = false;
  const taken = [];
  const deadline = Date.now() + 240_000;
  while (!done && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
    if (!existsSync(events)) continue;
    const lines = readFileSync(events, 'utf8').split('\n').filter(Boolean);
    for (; seen < lines.length; seen++) {
      const event = JSON.parse(lines[seen]);
      if (event.kind === 'shot') {
        const file = path.join(outDir, `${event.name}-${theme}.png`);
        await page.screenshot({ path: file, scale: 'device' });
        taken.push(file);
        writeFileSync(path.join(run, `ack-${event.name}`), '');
      } else if (event.kind === 'error') {
        console.error(`[${theme}] ${event.name}: ${event.message}`);
      } else if (event.kind === 'done') {
        done = true;
      }
    }
  }
  await browser.close().catch(() => {});
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 1200));
  try {
    process.kill(child.pid, 'SIGKILL');
  } catch {
    // Already gone.
  }
  if (existsSync(path.join(run, 'console.log'))) {
    const log = readFileSync(path.join(run, 'console.log'), 'utf8');
    const problems = log.split('\n').filter((l) => /\[(error|pageerror)\]/.test(l) && /./.test(l));
    for (const line of problems.slice(0, 10)) console.warn(`[${theme}] ${line}`);
  }
  console.log(`${theme}: ${done ? 'done' : 'timed out'}, ${taken.length} screenshots`);
  return done;
}

let ok = true;
try {
  for (const theme of selected) ok = (await runTheme(theme)) && ok;
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
process.exit(ok ? 0 : 1);
