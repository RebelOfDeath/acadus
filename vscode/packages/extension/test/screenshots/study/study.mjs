#!/usr/bin/env node
// Takes the screenshots of the UX study (notes/ux/vscode-shots/) with the scenario in study/scenario.ts.
//
//   npm run build && node packages/extension/test/screenshots/study/study.mjs --mode iris|empty|missing [--out DIR] [--themes dark] [--suffix before]
//
// The approach is the one of ../capture.mjs. The `missing` mode removes acadus-exp and LaTeX from the PATH.
//
// For each theme it copies the iris-classification example (with stand-in producers) to a temporary folder, starts
// VS Code with the extension and `scenario.ts` as its test module, attaches Playwright over the DevTools protocol,
// and takes a full resolution screenshot whenever the scenario writes `marker-<name>`.
// Needs: the VS Code binary (VSCODE_BIN, default the macOS location), `playwright-core`, and the repository root
// (the parent of the vscode folder; ACADUS_REPO_ROOT overrides).
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout } from 'node:timers';
import { chromium } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const extensionPath = path.resolve(here, '..', '..', '..');
const repoRoot = path.resolve(extensionPath, '..', '..');
const args = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce(
      (acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc),
      [],
    ),
);
const outDir = path.resolve(args.out ?? path.join(repoRoot, '..', 'notes', 'ux', 'vscode-shots'));
const themes = (args.themes ?? 'dark').split(',');
const mode = args.mode ?? 'iris';
const suffix = args.suffix ? `-${args.suffix}` : '';
const names = {
  light: 'Default Light Modern',
  dark: 'Default Dark Modern',
  hc: 'Default High Contrast',
};
const bin = process.env.VSCODE_BIN ?? '/Applications/Visual Studio Code.app/Contents/MacOS/Code';

const plugin = [process.env.ACADUS_REPO_ROOT, path.resolve(repoRoot, '..')].find(
  (candidate) =>
    candidate &&
    existsSync(path.join(candidate, 'examples', 'iris-classification', '.acadus', 'manifest.yaml')),
);
if (!plugin)
  throw new Error('The repository root with examples/ was not found; set ACADUS_REPO_ROOT');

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

async function freePort() {
  return await new Promise((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function capture(theme) {
  // Short paths: the IPC socket in the user data directory is limited to about 100 characters.
  const tmp = mkdtempSync(path.join(tmpdir(), 'acx-'));
  const project = path.join(tmp, 'iris');
  if (mode === 'empty') {
    mkdirSync(project, { recursive: true });
  } else {
    cpSync(path.join(plugin, 'examples', 'iris-classification'), project, { recursive: true });
    writeFileSync(path.join(project, 'scripts', 'eda.py'), FAKE_EDA);
    writeFileSync(path.join(project, 'scripts', 'train.py'), FAKE_TRAIN);
    mkdirSync(path.join(project, '.vscode'), { recursive: true });
    writeFileSync(
      path.join(project, '.vscode', 'settings.json'),
      JSON.stringify(
        mode === 'missing'
          ? {
              'acadus.runner.kind': 'acadus-exp',
              'acadus.runner.acadusExpExecutable': '/nonexistent/acadus-exp',
              'acadus.knowledgeBase.executablePath': '/nonexistent/acadus-kb',
            }
          : { 'acadus.runner.kind': 'built-in', 'acadus.latex.pdfSync': 'notify' },
      ),
    );
  }
  const shots = path.join(tmp, 'shots');
  mkdirSync(shots, { recursive: true });
  mkdirSync(path.join(tmp, 'ud', 'User'), { recursive: true });
  writeFileSync(
    path.join(tmp, 'ud', 'User', 'settings.json'),
    JSON.stringify({
      'workbench.colorTheme': names[theme],
      'workbench.startupEditor': 'none',
      'workbench.tips.enabled': false,
      'chat.disableAIFeatures': true,
      'update.mode': 'none',
      'telemetry.telemetryLevel': 'off',
      'security.workspace.trust.enabled': false,
      'window.restoreWindows': 'none',
      'editor.minimap.enabled': false,
      'editor.fontSize': 13,
      'acadus.ai.backend': 'none',
    }),
  );
  mkdirSync(outDir, { recursive: true });
  const port = await freePort();
  const child = spawn(
    bin,
    [
      `--extensionDevelopmentPath=${extensionPath}`,
      `--extensionTestsPath=${path.join(extensionPath, 'out', 'test', 'screenshots', 'study', 'scenario.js')}`,
      `--user-data-dir=${path.join(tmp, 'ud')}`,
      `--extensions-dir=${path.join(tmp, 'ext')}`,
      `--remote-debugging-port=${port}`,
      '--disable-extensions',
      '--disable-workspace-trust',
      '--skip-welcome',
      '--skip-release-notes',
      '--new-window',
      project,
    ],
    {
      env: {
        ...process.env,
        ...(mode === 'missing' ? { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' } : {}),
        ACADUS_SHOT_DIR: shots,
        ACADUS_STUDY: mode,
        ACADUS_FORBID_REAL_ENGINES: '1',
      },
      stdio: args.debug ? 'inherit' : 'ignore',
    },
  );
  let browser;
  for (let i = 0; i < 100 && !browser; i += 1) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  if (!browser) throw new Error('could not attach to VS Code');
  let page;
  for (let i = 0; i < 100 && !page; i += 1) {
    page = browser.contexts()[0]?.pages()[0];
    if (!page) await new Promise((r) => setTimeout(r, 300));
  }
  const taken = [];
  const done = new Set();
  const { readdirSync } = await import('node:fs');
  const deadline = Date.now() + 420_000;
  while (Date.now() < deadline) {
    const files = readdirSync(shots);
    if (files.includes('marker-done')) break;
    for (const file of files.filter((f) => f.startsWith('marker-') && f !== 'marker-done')) {
      const name = file.slice('marker-'.length);
      if (done.has(name)) continue;
      done.add(name);
      const target = path.join(outDir, `${name}-${theme}${suffix}.png`);
      await page.screenshot({ path: target, scale: 'device' });
      taken.push(target);
      writeFileSync(path.join(shots, `ack-${name}`), 'ok');
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  child.kill();
  await browser.close().catch(() => undefined);
  const { copyFileSync } = await import('node:fs');
  if (existsSync(path.join(shots, 'messages.jsonl')))
    copyFileSync(
      path.join(shots, 'messages.jsonl'),
      path.join(outDir, `messages-${mode}-${theme}${suffix}.jsonl`),
    );
  rmSync(tmp, { recursive: true, force: true });
  return taken;
}

for (const theme of themes) {
  console.log(`theme ${theme}`);
  for (const file of await capture(theme)) console.log(`  ${path.relative(repoRoot, file)}`);
}
