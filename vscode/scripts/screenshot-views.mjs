#!/usr/bin/env node
/* global document, setTimeout */
// Takes screenshots of the Acadus sidebar views in VS Code, in light, dark and high-contrast themes.
//
//   npm run build
//   node scripts/screenshot-views.mjs [--themes light,dark,hc] [--views overview,provenance,issues,runs,experiments,zotero]
//                                     [--mode real|demo] [--out docs/screenshots/views] [--keep]
//
// `real` runs the built extension on a temporary copy of the iris-classification example (with the run records
// of its leftovers) and shows what the services find. `demo` runs the views harness (test/views-harness), which
// has the same views over fake Experiments and Zotero data, since neither acadus-exp nor Zotero is available.
// Needs the VS Code app (VSCODE_BIN overrides the macOS default) and playwright-core. The window is driven over
// the Chrome DevTools protocol, so nothing is injected into the extension.
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { prepareViewsHarness } from './prepare-views-harness.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** The repository root (the folder that holds `examples/`), found by walking up (the repository can be a worktree). */
function findAcadus() {
  for (let dir = root; dir !== path.dirname(dir); dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, 'examples', 'iris-classification'))) return dir;
  }
  throw new Error('examples/iris-classification was not found above ' + root);
}
const acadus = process.env.ACADUS_HOME ?? findAcadus();
const argv = process.argv.slice(2);
const option = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const themes = option('themes', 'light,dark,hc').split(',');
const mode = option('mode', 'real');
const outDir = path.resolve(root, option('out', 'docs/screenshots/views'));
const VIEWS = {
  overview: { name: 'Overview', command: 'Acadus: Show Overview' },
  provenance: { name: 'Provenance', command: 'Acadus: Show Provenance' },
  issues: { name: 'Issues', command: 'Acadus: Show Issues' },
  runs: { name: 'Runs', command: 'Acadus: Show Runs' },
  experiments: { name: 'Experiments', command: 'Acadus: Show Experiments' },
  zotero: { name: 'Zotero', command: 'Acadus: Show Zotero' },
};
const views = option('views', Object.keys(VIEWS).join(',')).split(',');
const THEME_NAMES = {
  light: 'Default Light Modern',
  dark: 'Default Dark Modern',
  hc: 'Default High Contrast',
};
const bin = process.env.VSCODE_BIN ?? '/Applications/Visual Studio Code.app/Contents/MacOS/Code';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The iris example with the run records of its leftovers, in a temporary folder. */
function prepareProject(tmp) {
  const project = path.join(tmp, 'iris-classification');
  cpSync(path.join(acadus, 'examples', 'iris-classification'), project, {
    recursive: true,
    filter: (source) => !source.endsWith('.DS_Store'),
  });
  const leftovers = path.join(
    acadus,
    'acadus-plugin',
    'python',
    'examples',
    'iris-classification',
    '.acadus',
    'runs',
  );
  if (existsSync(leftovers))
    cpSync(leftovers, path.join(project, '.acadus', 'runs'), { recursive: true });
  return project;
}

async function freePort() {
  return await new Promise((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function runTheme(theme) {
  const tmp = mkdtempSync(path.join(tmpdir(), 'acx-'));
  const project = prepareProject(tmp);
  const userData = path.join(tmp, 'ud');
  const extensions = path.join(tmp, 'ext');
  mkdirSync(path.join(userData, 'User'), { recursive: true });
  mkdirSync(extensions, { recursive: true });
  writeFileSync(
    path.join(userData, 'User', 'settings.json'),
    JSON.stringify({
      'workbench.colorTheme': THEME_NAMES[theme],
      'workbench.startupEditor': 'none',
      'workbench.tips.enabled': false,
      'workbench.secondarySideBar.defaultVisibility': 'hidden',
      'chat.disableAIFeatures': true,
      'update.mode': 'none',
      'telemetry.telemetryLevel': 'off',
      'extensions.ignoreRecommendations': true,
      'security.workspace.trust.enabled': false,
      'window.restoreWindows': 'none',
      'window.commandCenter': false,
      'editor.minimap.enabled': false,
      'workbench.layoutControl.enabled': false,
      'window.zoomLevel': 0,
      // Never show the library of the machine the screenshots are taken on.
      'acadus.zotero.localApiBaseUrl': 'http://127.0.0.1:9',
    }),
  );
  const devPath =
    mode === 'demo' ? prepareViewsHarness(root) : path.join(root, 'packages', 'extension');
  const port = await freePort();
  const child = spawn(
    bin,
    [
      `--extensionDevelopmentPath=${devPath}`,
      `--user-data-dir=${userData}`,
      `--extensions-dir=${extensions}`,
      `--remote-debugging-port=${port}`,
      '--new-window',
      '--skip-welcome',
      '--skip-release-notes',
      '--disable-workspace-trust',
      '--disable-extensions',
      project,
    ],
    {
      stdio: 'ignore',
      env: { ...process.env, ACADUS_HARNESS_PROJECT: project, ACADUS_FORBID_REAL_ENGINES: '1' },
    },
  );
  let browser;
  try {
    for (let i = 0; i < 100 && !browser; i++) {
      try {
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
      } catch {
        await sleep(300);
      }
    }
    if (!browser) throw new Error('could not attach to VS Code');
    let page;
    for (let i = 0; i < 100 && !page; i++) {
      page = browser
        .contexts()[0]
        ?.pages()
        .find((p) => !p.url().startsWith('devtools'));
      if (!page) await sleep(300);
    }
    page.on('console', (message) => {
      if (
        ['error', 'warning'].includes(message.type()) &&
        /acadus|webview|Acadus/.test(message.text() + message.location().url)
      ) {
        console.error(`[console ${message.type()}] ${message.text().slice(0, 300)}`);
      }
    });
    page.on('pageerror', (error) => console.error(`[page error] ${error.message.slice(0, 300)}`));
    await page.waitForSelector('.monaco-workbench', { timeout: 60000 });
    await page.waitForSelector('.part.sidebar', { timeout: 30000 });
    await sleep(2500);
    await widenSidebar(page);
    for (const view of views) await shoot(page, theme, view);
  } finally {
    await browser?.close().catch(() => undefined);
    child.kill('SIGTERM');
    await sleep(1000);
    child.kill('SIGKILL');
    if (!argv.includes('--keep')) rmSync(tmp, { recursive: true, force: true });
  }
}

/** Drag the sash between the sidebar and the editor so the views are about 430 px wide. */
async function widenSidebar(page) {
  const box = await page.locator('.part.sidebar').boundingBox();
  if (!box) return;
  const target = 430;
  if (Math.abs(box.width - target) < 8) return;
  const x = box.x + box.width;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(box.x + target, y, { steps: 8 });
  await page.mouse.up();
  await sleep(500);
}

async function runCommand(page, title) {
  await page.keyboard.press('F1');
  await page.waitForSelector('.quick-input-widget:not([style*="display: none"]) input', {
    timeout: 10000,
  });
  await page.keyboard.type(title, { delay: 8 });
  await sleep(400);
  await page.keyboard.press('Enter');
  await sleep(900);
}

/** Collapse the other Acadus views and expand `name`, so the screenshot shows one view with the room it can have. */
async function showOnly(page, name) {
  const headers = page.locator('.part.sidebar .pane-header');
  const count = await headers.count();
  for (let i = 0; i < count; i++) {
    const header = headers.nth(i);
    const title = (
      await header
        .locator('.title')
        .first()
        .textContent()
        .catch(() => '')
    )?.trim();
    const expanded = (await header.getAttribute('aria-expanded')) === 'true';
    const wanted = title?.toLowerCase() === name.toLowerCase();
    if (wanted !== expanded) await header.click({ position: { x: 24, y: 10 } });
  }
  await sleep(500);
}

/** Wait until the webview of the view has drawn something, or the tree has rows. */
async function waitForContent(page, view) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (view === 'provenance' || view === 'issues') {
      if (
        (await page
          .locator(
            '.part.sidebar .pane-body.expanded .monaco-list-row, .part.sidebar .pane-body .monaco-list-row',
          )
          .count()) > 0
      )
        return;
      if ((await page.locator('.part.sidebar .welcome-view-content').count()) > 0) return;
    } else {
      // The page of a view sets its own title (`Acadus Runs`), so the right frame is found by it.
      for (const frame of page.frames()) {
        if (frame === page.mainFrame()) continue;
        const title = await frame.title().catch(() => '');
        if (title !== `Acadus ${VIEWS[view].name}`) continue;
        const drawn = await frame
          .evaluate(() => (document.getElementById('root')?.textContent?.length ?? 0) > 5)
          .catch(() => false);
        if (drawn) return;
      }
    }
    await sleep(250);
  }
}

/** The frame of a view's page, found by its title. */
function frameOf(page, view) {
  return page
    .frames()
    .find(
      (frame) =>
        frame !== page.mainFrame() &&
        frame.url() !== '' &&
        frame.name() !== undefined &&
        titles.get(frame) === `Acadus ${VIEWS[view].name}`,
    );
}

const titles = new Map();
async function indexFrames(page) {
  for (const frame of page.frames()) titles.set(frame, await frame.title().catch(() => ''));
}

/** Extra states of the views that need a click: a selected experiment and the Zotero items of a collection (demo mode). */
async function extraStates(page, theme, view) {
  if (mode !== 'demo') return;
  await indexFrames(page);
  const frame = frameOf(page, view);
  if (!frame) return;
  const capture = async (name) => {
    await sleep(900);
    await snapshot(page, theme, name);
  };
  if (view === 'experiments') {
    await frame.locator('.acadus-grid__row', { hasText: 'lr-sweep' }).first().click();
    await sleep(900);
    await capture('experiments-detail');
    await frame.getByRole('tab', { name: 'Comparison' }).click();
    await capture('experiments-compare');
  }
  if (view === 'zotero') {
    await frame.getByRole('treeitem', { name: 'Optimizers' }).click();
    await sleep(900);
    await frame.locator('[aria-label="Items"] .acadus-grid__row').nth(1).click();
    await capture('zotero-items');
  }
}

async function snapshot(page, theme, name) {
  const activity = await page.locator('.part.activitybar').boundingBox();
  const sidebar = await page.locator('.part.sidebar').boundingBox();
  if (!sidebar) throw new Error('no sidebar');
  const x = activity ? activity.x : sidebar.x;
  const clip = { x, y: sidebar.y, width: sidebar.x + sidebar.width - x, height: sidebar.height };
  mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `${mode === 'demo' ? 'demo-' : ''}${name}-${theme}.png`);
  await page.screenshot({ path: file, clip, scale: 'device' });
  console.log(path.relative(root, file));
}

async function shoot(page, theme, view) {
  const spec = VIEWS[view];
  await runCommand(page, spec.command);
  await showOnly(page, spec.name);
  await waitForContent(page, view);
  await sleep(700);
  await snapshot(page, theme, view);
  await extraStates(page, theme, view);
}

for (const theme of themes) await runTheme(theme);
process.exit(0);
