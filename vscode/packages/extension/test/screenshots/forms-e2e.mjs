#!/usr/bin/env node
// Drives every form in a real VS Code window (the webviews through the DevTools protocol), changes every control,
// submits, and checks that each changed value is in the result the form returned.
//
//   npm run build && node packages/extension/test/screenshots/forms-e2e.mjs
//
// Needs the `code` binary (VSCODE_BIN overrides the macOS default) and playwright-core.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const here = import.meta.dirname;
const extensionRoot = path.resolve(here, '..', '..');
const bin = process.env.VSCODE_BIN ?? '/Applications/Visual Studio Code.app/Contents/MacOS/Code';
const scratch = mkdtempSync(path.join(tmpdir(), 'ace-'));
const dev = path.join(scratch, 'dev');
mkdirSync(dev, { recursive: true });
const manifest = JSON.parse(readFileSync(path.join(extensionRoot, 'package.json'), 'utf8'));
writeFileSync(
  path.join(dev, 'package.json'),
  JSON.stringify({
    name: 'acadus-e2e',
    publisher: 'acadus',
    version: '0.0.0',
    engines: { vscode: manifest.engines.vscode },
    main: './extension.js',
    activationEvents: ['onStartupFinished'],
  }),
);
await build({
  entryPoints: [path.join(here, 'e2e.ts')],
  outfile: path.join(dev, 'extension.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['vscode'],
  logLevel: 'error',
});
cpSync(path.join(extensionRoot, 'media'), path.join(dev, 'media'), { recursive: true });

const run = mkdtempSync(path.join(scratch, 'r-'));
const ud = path.join(run, 'ud');
mkdirSync(path.join(ud, 'User'), { recursive: true });
mkdirSync(path.join(run, 'ws'));
writeFileSync(
  path.join(ud, 'User', 'settings.json'),
  JSON.stringify({
    'workbench.startupEditor': 'none',
    'workbench.activityBar.location': 'hidden',
    'chat.disableAIFeatures': true,
    'update.mode': 'none',
    'telemetry.telemetryLevel': 'off',
    'security.workspace.trust.enabled': false,
    'window.restoreWindows': 'none',
    'workbench.secondarySideBar.defaultVisibility': 'hidden',
  }),
);
const port = await new Promise((res) => {
  const s = createServer().listen(0, '127.0.0.1', () => {
    const p = s.address().port;
    s.close(() => res(p));
  });
});
const child = spawn(
  bin,
  [
    `--extensionDevelopmentPath=${dev}`,
    `--user-data-dir=${ud}`,
    `--extensions-dir=${path.join(run, 'ext')}`,
    `--remote-debugging-port=${port}`,
    '--new-window',
    '--skip-welcome',
    '--disable-workspace-trust',
    path.join(run, 'ws'),
  ],
  {
    env: { ...process.env, ACADUS_SHOT_DIR: run, ACADUS_FORBID_REAL_ENGINES: '1' },
    stdio: 'ignore',
  },
);
let browser;
for (let i = 0; i < 100 && !browser; i++) {
  try {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  } catch {
    await sleep(300);
  }
}
let page;
for (let i = 0; i < 100 && !page; i++) {
  page = browser.contexts()[0]?.pages()[0];
  if (!page) await sleep(300);
}

/** The frame of the form that is open. */
async function formFrame() {
  for (let i = 0; i < 100; i++) {
    for (const frame of page.frames()) {
      if (
        frame.url().includes('vscode-webview') &&
        (await frame
          .locator('.form-shell')
          .count()
          .catch(() => 0)) > 0
      )
        return frame;
    }
    await sleep(200);
  }
  throw new Error('no form frame');
}
page.setDefaultTimeout(8000);
const step = (what) => console.log(`  step: ${what}`);
const fill = async (frame, host, text) =>
  (step(`fill ${host}`), frame.locator(host)).locator('input, textarea').first().fill(text);
const click = async (frame, text, nth = 0) => (
  step(`click ${text}`),
  frame.getByText(text, { exact: true }).nth(nth).click()
);
const choose = async (frame, host, option) => {
  step(`choose ${option} in ${host}`);
  const select = frame.locator(
    host.startsWith('vscode-single-select') ? host : `${host} vscode-single-select`,
  );
  await select.click();
  await select.locator('.option', { hasText: option }).first().click();
};
const press = async (frame, label) =>
  frame.locator('vscode-button', { hasText: label }).first().click();

const scenarios = {
  async initialize(f) {
    await fill(f, '#manuscript-root', 'text/paper');
    await choose(f, '#paper-template', 'ACM');
    for (const label of [
      'Create example producer script',
      'Initialize git if absent',
      'Add acadus-exp to requirements.txt',
      'Gitignore results/ and figures/ (not recommended, see help)',
      'Connect to Overleaf',
    ])
      await click(f, label);
    await sleep(500);
    await press(f, 'Initialize');
  },
  async registerProducer(f) {
    await fill(f, '#producer-id', 'trainer');
    await f.locator('vscode-checkbox[aria-label="Include fig_loss"]').click();
    await fill(f, 'vscode-textfield[aria-label="Artifact id of row 2"]', 'acc');
    await choose(f, 'vscode-single-select[aria-label="Kind of row 3"]', 'value');
    await fill(f, 'vscode-textfield[aria-label="Selector of row 2"]', '$.acc');
    await fill(f, 'vscode-textfield[aria-label="Format of row 2"]', '.2%');
    await press(f, 'Register');
  },
  async declareArtifact(f) {
    await fill(f, '#producer-id', 'trainer');
    await fill(f, '#artifact-id', 'acc');
    await choose(f, '#artifact-kind', 'figure');
    await fill(f, '#artifact-path', 'figures/acc.png');
    await fill(f, '#artifact-selector', '$.acc');
    await fill(f, '#artifact-format', '.1%');
    await fill(f, '#artifact-extra-inputs', 'data/a.csv, data/b.csv');
    await press(f, 'Declare');
  },
  async recordResult(f) {
    await choose(f, '#outcome', 'mixed');
    await fill(f, '#statement', 'It held on all seeds.');
    await fill(f, '#tests', 'idea-x-abcdef@2');
    await press(f, 'Record');
  },
  async feedback(f) {
    step('uncheck draft 2');
    await f.locator('#use-1 vscode-checkbox').click();
    await fill(f, '#statement-0', 'Edited statement.');
    await fill(f, '#why-0', 'Edited why.');
    await press(f, 'File selected');
  },
};

const expected = {
  initialize: {
    manuscriptRoot: 'text/paper',
    paperTemplate: 'acm',
    createExampleProducer: true,
    initGit: true,
    appendRequirements: false,
    gitignoreArtifacts: true,
    connectOverleaf: true,
  },
  registerProducer: {
    producerId: 'trainer',
    artifacts: [
      { id: 'acc', kind: 'value', path: 'results/m.json', selector: '$.acc', format: '.2%' },
      {
        id: 'confusion',
        kind: 'value',
        path: 'figures/confusion.pdf',
        selector: null,
        format: null,
      },
    ],
  },
  declareArtifact: {
    producerId: 'trainer',
    artifact: {
      id: 'acc',
      kind: 'figure',
      path: 'figures/acc.png',
      selector: '$.acc',
      format: '.1%',
    },
    extraInputs: ['data/a.csv', 'data/b.csv'],
  },
  recordResult: { outcome: 'mixed', statement: 'It held on all seeds.', tests: 'idea-x-abcdef@2' },
  feedback: {
    drafts: [{ index: 0, label: '', statement: 'Edited statement.', rationale: 'Edited why.' }],
  },
  changeTemplate: 'acm',
};

const events = path.join(run, 'events.jsonl');
let seen = 0;
let done = false;
const results = {};
const failures = [];
const deadline = Date.now() + 240_000;
while (!done && Date.now() < deadline) {
  await sleep(150);
  if (!existsSync(events)) continue;
  const lines = readFileSync(events, 'utf8').split('\n').filter(Boolean);
  for (; seen < lines.length; seen++) {
    const ev = JSON.parse(lines[seen]);
    if (ev.kind === 'opened') {
      try {
        if (ev.name === 'changeTemplate') {
          await sleep(1500);
          await page.keyboard.type('ACM');
          await sleep(500);
          await page.keyboard.press('Enter');
        } else {
          const frame = await formFrame();
          await sleep(1200);
          await scenarios[ev.name](frame);
        }
      } catch (error) {
        failures.push(`${ev.name}: driving failed: ${String(error).split('\n')[0]}`);
      }
    } else if (ev.kind === 'result') results[ev.name] = ev.value;
    else if (ev.kind === 'error') failures.push(`host: ${ev.message}`);
    else if (ev.kind === 'done') done = true;
  }
}
await browser.close().catch(() => {});
child.kill('SIGTERM');
await sleep(1000);
try {
  process.kill(child.pid, 'SIGKILL');
} catch {
  /* gone */
}
rmSync(scratch, { recursive: true, force: true });

for (const [name, want] of Object.entries(expected)) {
  try {
    assert.deepEqual(results[name], want);
    console.log(`ok   ${name}`);
  } catch {
    console.log(
      `FAIL ${name}\n  expected ${JSON.stringify(want)}\n  got      ${JSON.stringify(results[name])}`,
    );
    failures.push(name);
  }
}
for (const f of failures) console.log(`problem: ${f}`);
process.exit(failures.length === 0 && done ? 0 : 1);
