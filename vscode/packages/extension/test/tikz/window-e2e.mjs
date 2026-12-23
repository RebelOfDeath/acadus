// Drives the diagram editor in a real VS Code window with real keys and clicks (DevTools protocol): undo in
// the .tikz editor and beside a source, undo inside a text field, focus after undo, and a window reload.
//
//   npm run test:integration:docker        runs it after the suites
//
// It opens a window, so never run it on a machine where someone is working. VSCODE_BIN names the editor.
/* global document -- the functions given to `evaluate` run in the page */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright-core';

const bin = process.env.VSCODE_BIN;
if (!bin) throw new Error('VSCODE_BIN names the VS Code to start.');
const extension = path.resolve(import.meta.dirname, '..', '..');
const scratch = await mkdtemp(path.join(tmpdir(), 'acadus-tikz-window-'));
const workspace = path.join(scratch, 'ws');
const userData = path.join(scratch, 'user-data');
await mkdir(path.join(userData, 'User'), { recursive: true });
// A project with a manifest: the extension activates when the window loads, also after a reload, which is what
// gives a restored panel its page.
await mkdir(path.join(workspace, '.acadus'), { recursive: true });
await writeFile(path.join(workspace, '.acadus', 'manifest.yaml'), 'version: 1\nproducers: []\n');

const picture = (word) => `\\begin{tikzpicture}\n\\node[draw] {${word}};\n\\end{tikzpicture}\n`;
const figure = path.join(workspace, 'fig.tikz');
const paper = path.join(workspace, 'paper.tex');
await writeFile(figure, picture('Alpha'));
await writeFile(
  paper,
  `\\documentclass{article}\n\\usepackage{tikz}\n\\begin{document}\n${picture('One')}\n${picture('Two')}\\end{document}\n`,
);
await writeFile(
  path.join(userData, 'User', 'settings.json'),
  JSON.stringify({
    'workbench.startupEditor': 'none',
    'workbench.editorAssociations': { '*.tikz': 'acadus.tikzEditor' },
    'files.autoSave': 'afterDelay',
    'files.autoSaveDelay': 100,
    'chat.disableAIFeatures': true,
    'update.mode': 'none',
    'telemetry.telemetryLevel': 'off',
    'security.workspace.trust.enabled': false,
    'workbench.secondarySideBar.defaultVisibility': 'hidden',
    'acadus.ai.backend': 'none',
  }),
);

const port = await new Promise((resolve) => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});
const child = spawn(
  bin,
  [
    `--extensionDevelopmentPath=${extension}`,
    `--user-data-dir=${userData}`,
    `--extensions-dir=${path.join(scratch, 'extensions')}`,
    `--remote-debugging-port=${port}`,
    '--disable-extensions',
    '--disable-workspace-trust',
    '--skip-welcome',
    '--skip-release-notes',
    workspace,
    figure,
  ],
  { env: { ...process.env, ACADUS_FORBID_REAL_ENGINES: '1' }, stdio: 'ignore' },
);

async function until(what, probe, timeoutMs = 30_000) {
  const started = Date.now();
  let last;
  for (;;) {
    try {
      const value = await probe();
      if (value) return value;
    } catch (error) {
      last = error;
    }
    if (Date.now() - started > timeoutMs)
      throw new Error(`Timed out waiting for ${what}${last ? `: ${last.message}` : ''}`);
    await sleep(100);
  }
}

const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
let browser;
let page;
const results = [];

/** The page of the one diagram editor that is open, once it has drawn its picture. */
const editor = () =>
  until('the diagram editor', async () => {
    for (const frame of page.frames()) {
      if (
        (await frame
          .locator('.tz-canvas svg path')
          .count()
          .catch(() => 0)) > 0
      )
        return frame;
    }
    return undefined;
  });

const command = async (title) => {
  await page.locator('.statusbar').click({ position: { x: 600, y: 10 } });
  await page.keyboard.press('F1');
  await page.locator('.quick-input-widget input').waitFor();
  await page.keyboard.type(title);
  await page.locator('.quick-input-list .monaco-list-row', { hasText: title }).first().waitFor();
  await page.keyboard.press('Enter');
  await sleep(500);
};

const text = (file) => readFile(file, 'utf8');
/** The file shows `word`, and still does a moment later: one key press did not do two things. */
async function shows(file, word) {
  await until(`{${word}} in ${path.basename(file)}`, async () =>
    (await text(file)).includes(`{${word}}`),
  );
  await sleep(1200);
  assert.ok((await text(file)).includes(`{${word}}`), `{${word}} stays: ${await text(file)}`);
}

async function openField(frame) {
  const box = await frame.locator('.tz-canvas').boundingBox();
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  const field = frame.locator('.tz-text-editor');
  await field.waitFor({ timeout: 10_000 });
  return field;
}

async function rename(frame, word) {
  await openField(frame);
  await page.keyboard.press(`${mod}+a`);
  await page.keyboard.type(word);
  await page.keyboard.press('Enter');
}

const focused = (frame) =>
  frame.evaluate(() => ({
    window: document.hasFocus(),
    element: document.activeElement?.className ?? '',
  }));

async function step(name, work) {
  try {
    await work();
    results.push(`ok   ${name}`);
  } catch (error) {
    await page.screenshot({ path: `${process.env.ACADUS_TIKZ_SHOT}.${results.length}.png` });
    results.push(`FAIL ${name}\n     ${error.message.split('\n').slice(0, 6).join('\n     ')}`);
  }
}

async function history(file, frame, words) {
  const [first, second, third] = words;
  await rename(frame, second);
  await shows(file, second);
  await rename(frame, third);
  await shows(file, third);
  await page.keyboard.press(`${mod}+z`);
  await shows(file, second);
  await page.keyboard.press(`${mod}+z`);
  await shows(file, first);
  await page.keyboard.press(`${mod}+Shift+z`);
  await shows(file, second);
}

async function fieldUndo(file, frame) {
  const before = await text(file);
  const field = await openField(frame);
  const value = await field.inputValue();
  await page.keyboard.type('xyz');
  assert.equal(await field.inputValue(), `${value}xyz`);
  await page.keyboard.press(`${mod}+z`);
  await sleep(1000);
  const undone = await field.inputValue();
  assert.ok(undone !== `${value}xyz` && undone.startsWith(value), `typing was undone: ${undone}`);
  assert.equal(await text(file), before, 'the document did not change');
  await page.keyboard.press('Escape');
}

try {
  browser = await until('the window', () => chromium.connectOverCDP(`http://127.0.0.1:${port}`));
  page = await until('the workbench', () => browser.contexts()[0]?.pages()[0]);
  page.setDefaultTimeout(15_000);

  await command('View: Close All Editors');
  await page.keyboard.press(`${mod}+p`);
  await page.keyboard.type('fig.tikz');
  await page.locator('.quick-input-list .monaco-list-row', { hasText: 'fig.tikz' }).waitFor();
  await page.keyboard.press('Enter');
  await command('View: Reopen Editor With...');
  await page
    .locator('.quick-input-list .monaco-list-row', { hasText: 'Acadus Diagram Editor' })
    .click();
  await step('.tikz editor: one undo and one redo per key press', async () => {
    await history(figure, await editor(), ['Alpha', 'Beta', 'Gamma']);
  });
  await step('.tikz editor: the keys of the editor do not reach VS Code', async () => {
    const frame = await editor();
    await page.keyboard.press(`${mod}+g`);
    await sleep(1000);
    assert.ok(!(await page.locator('.quick-input-widget').isVisible()), 'Go to Line did not open');
    await page.keyboard.press(`${mod}+a`);
    await page.keyboard.press('Delete');
    await until('an empty picture', async () => !(await text(figure)).includes('\\node'));
    await page.keyboard.press(`${mod}+z`);
    await until('the node again', async () => (await text(figure)).includes('\\node'));
    await frame.locator('.tz-canvas svg path').first().waitFor({ state: 'attached' });
  });
  await step('.tikz editor: undo in a text field undoes the typing there', async () => {
    await fieldUndo(figure, await editor());
  });

  await command('View: Close All Editors');
  await page.keyboard.press(`${mod}+p`);
  await page.keyboard.type('paper.tex');
  await page.locator('.quick-input-list .monaco-list-row', { hasText: 'paper.tex' }).waitFor();
  await page.keyboard.press('Enter');
  await page.locator('.monaco-editor .view-lines').first().waitFor();
  // The caret in the second picture, so that the panel shows that one.
  await page.keyboard.press('Control+g');
  await page.keyboard.type('9');
  await page.keyboard.press('Enter');
  await command('Acadus: Edit TikZ Diagram');

  await step('beside the source: one undo per key press', async () => {
    await history(paper, await editor(), ['Two', 'Three', 'Four']);
    assert.ok((await text(paper)).includes('{One}'));
  });
  await step('beside the source: the page has the focus again after undo', async () => {
    const state = await focused(await editor());
    assert.ok(state.window, JSON.stringify(state));
    // A key reaches the page without a click: the tool changes.
    await page.keyboard.press('r');
    const frame = await editor();
    await until(
      'the rectangle tool',
      async () => (await frame.locator('[aria-pressed="true"][aria-label^="Box"]').count()) > 0,
      5000,
    );
    await page.keyboard.press('v');
  });
  await step('beside the source: undo in a text field undoes the typing there', async () => {
    await fieldUndo(paper, await editor());
  });

  await step('a window reload restores the panel on its picture', async () => {
    await command('Developer: Reload Window');
    await sleep(3000);
    await until(
      'the restored tab',
      async () => (await page.locator('.tab', { hasText: 'Diagram: paper.tex' }).count()) > 0,
    );
    await rename(await editor(), 'Restored');
    await shows(paper, 'Restored');
    assert.ok((await text(paper)).includes('{One}'), 'the other picture is as before');
  });
} catch (error) {
  results.push(`FAIL the run\n     ${error.message}`);
} finally {
  if (process.env.ACADUS_TIKZ_SHOT) await page?.screenshot({ path: process.env.ACADUS_TIKZ_SHOT });
  const { execSync } = await import('node:child_process');
  console.log(
    execSync(
      `find "${userData}/logs" -iname '*acadus*.log' -exec sh -c 'echo "== $1"; tail -40 "$1"' _ {} \\; || true`,
    ).toString(),
  );
  await browser?.close().catch(() => undefined);
  child.kill('SIGKILL');
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

console.log(`\n=== the diagram editor in a window\n${results.join('\n')}`);
process.exit(results.some((line) => line.startsWith('FAIL')) ? 1 : 0);
